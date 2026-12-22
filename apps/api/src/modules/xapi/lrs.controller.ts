import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Put, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { CurrentUser, NoCsrf, Public, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { OutboxService } from '../../common/outbox.service.js';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { recordEvent } from '../../common/learning-record.js';
import { applyResult } from '../assessment/gradebook.js';
import { checkCompletion } from '../learning/completion.js';
import { webOrigin } from '../packages/token.js';
import { agentKey, CMI5_CATEGORY, CMI5_MOVEON, CMI5_SESSION_EXT, CMI5_VERBS, isIri, isoSeconds, isUuid, moveOnMet, V, validateStatement, XAPI_VERSION } from './xapi.js';
import { type Cmi5Session, redeemFetch, saveSession, sessionByToken } from './cmi5.js';

class ClientDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsBoolean() canRead: boolean;
  @IsBoolean() canWrite: boolean;
}

type Caller = { kind: 'client'; client: any; read: boolean; write: boolean } | { kind: 'cmi5'; s: Cmi5Session; token: string };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Kho xAPI (LRS) theo xAPI 1.0.3: Statement API, State API, Agent Profile API, About.
 * Hai kiểu xác thực: khóa công cụ bên ngoài (HTTP Basic key:secret, quản trị cấp) và auth-token của phiên cmi5.
 * Phiên cmi5 chỉ ghi, đọc được dữ liệu của chính người học, đúng AU, đúng đăng ký.
 */
@Controller()
export class LrsController {
  constructor(private prisma: PrismaService, private redis: RedisService, private outbox: OutboxService, private audit: AuditService) {}

  private head(res: Response) {
    res.setHeader('X-Experience-API-Version', XAPI_VERSION);
    res.setHeader('Cache-Control', 'no-store');
  }

  private async caller(req: Request, res: Response): Promise<Caller> {
    this.head(res);
    const v = String(req.headers['x-experience-api-version'] ?? '');
    if (!/^1\.0(\.\d+)?$/.test(v)) throw new BadRequestException('Thiếu hoặc sai header X-Experience-API-Version (cần 1.0.x)');
    const h = String(req.headers.authorization ?? '');
    const m = /^Basic\s+(.+)$/i.exec(h);
    if (!m) { res.setHeader('WWW-Authenticate', 'Basic realm="LRS"'); throw new UnauthorizedException('Cần xác thực'); }
    const s = await sessionByToken(this.redis, m[1].trim());
    if (s) return { kind: 'cmi5', s, token: m[1].trim() };
    const [key, secret] = Buffer.from(m[1], 'base64').toString().split(':');
    const c = key && secret ? await this.prisma.lrsClient.findUnique({ where: { key } }) : null;
    const a = Buffer.from(c?.secretHash ?? ''), b = Buffer.from(sha(secret ?? ''));
    if (!c || c.revokedAt || a.length !== b.length || !timingSafeEqual(a, b)) { res.setHeader('WWW-Authenticate', 'Basic realm="LRS"'); throw new UnauthorizedException('Sai khóa LRS'); }
    if (!c.lastUsedAt || Date.now() - c.lastUsedAt.getTime() > 60_000) void this.prisma.lrsClient.update({ where: { id: c.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
    return { kind: 'client', client: c, read: c.canRead, write: c.canWrite };
  }

  @Public() @Get('xapi/about')
  about(@Res() res: Response) {
    this.head(res);
    res.json({ version: ['1.0.3', '1.0.2', '1.0.1', '1.0.0'], extensions: {} });
  }

  // ─── cmi5: đổi mã fetch lấy auth-token ───
  @Public() @NoCsrf() @Post('xapi/cmi5/fetch/:code') @HttpCode(200)
  async fetch(@Param('code') code: string, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const token = await redeemFetch(this.redis, code);
    // cmi5 mục 8.2.3: gọi lần hai trả lỗi dạng JSON
    if (!token) return res.json({ 'error-code': '1', 'error-text': 'Mã fetch đã dùng hoặc hết hạn' });
    res.json({ 'auth-token': token });
  }

  // ─── Statement API ───
  @Public() @NoCsrf() @Post('xapi/statements') @HttpCode(200)
  async post(@Req() req: Request, @Res() res: Response) {
    const who = await this.caller(req, res);
    const list = Array.isArray(req.body) ? req.body : [req.body];
    if (!list.length || list.length > 100) throw new BadRequestException('Gửi từ 1 đến 100 statement mỗi lần');
    const ids: string[] = [];
    for (const s of list) ids.push(await this.store(who, s));
    res.json(ids);
  }

  @Public() @NoCsrf() @Put('xapi/statements') @HttpCode(204)
  async put(@Req() req: Request, @Res() res: Response, @Query('statementId') sid: string) {
    const who = await this.caller(req, res);
    if (!isUuid(sid)) throw new BadRequestException('Cần statementId là UUID');
    if (req.body?.id && req.body.id !== sid) throw new BadRequestException('id trong statement khác statementId');
    await this.store(who, { ...req.body, id: sid });
    res.status(204).end();
  }

  @Public() @Get('xapi/statements')
  async get(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) {
    const who = await this.caller(req, res);
    if (who.kind === 'client' && !who.read) throw new ForbiddenException('Khóa này không được đọc statement');
    const own = who.kind === 'cmi5' ? { registration: who.s.reg, agentKey: who.s.actorKey } : {};
    const one = q.statementId ?? q.voidedStatementId;
    if (one) {
      const r = await this.prisma.xapiStatement.findFirst({ where: { id: one, voided: !!q.voidedStatementId, ...own } });
      if (!r) throw new NotFoundException('Không có statement này');
      return res.json(r.statement);
    }
    let agent: string | null = null;
    if (q.agent) { try { agent = agentKey(JSON.parse(q.agent)); } catch { throw new BadRequestException('agent không phải JSON hợp lệ'); } }
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
    const where: any = {
      voided: false, ...own,
      ...(q.verb ? { verbId: q.verb } : {}), ...(q.activity ? { activityId: q.activity } : {}), ...(q.registration ? { registration: q.registration } : {}),
      ...(agent ? { agentKey: agent } : {}),
      ...(q.since || q.until ? { stored: { ...(q.since ? { gt: new Date(q.since) } : {}), ...(q.until ? { lte: new Date(q.until) } : {}) } } : {}),
    };
    const rows = await this.prisma.xapiStatement.findMany({ where, orderBy: { stored: q.ascending === 'true' ? 'asc' : 'desc' }, take: limit });
    res.setHeader('X-Experience-API-Consistent-Through', new Date().toISOString());
    res.json({ statements: rows.map((r) => r.statement), more: '' });
  }

  /** Lưu một statement; với phiên cmi5 thì kiểm tra luật cmi5 và cập nhật kết quả bài. */
  private async store(who: Caller, s: any): Promise<string> {
    validateStatement(s);
    if (who.kind === 'client' && !who.write) throw new ForbiddenException('Khóa này không được ghi statement');
    const ak = agentKey(s.actor)!;
    const activityId = (s.object?.objectType ?? 'Activity') === 'Activity' ? s.object.id : null;
    const reg = s.context?.registration ?? null;
    if (who.kind === 'cmi5') {
      const x = who.s;
      if (ak !== x.actorKey) throw new ForbiddenException('actor khác người học của phiên cmi5');
      if (reg !== x.reg) throw new ForbiddenException('context.registration khác đăng ký của phiên');
      if (x.ended) throw new ForbiddenException('Phiên cmi5 đã kết thúc (terminated)');
      if (CMI5_VERBS.has(s.verb.id)) {
        if (activityId !== x.activityId) throw new ForbiddenException('statement cmi5 phải nói về đúng AU đang mở');
        const sid = s.context?.extensions?.[CMI5_SESSION_EXT];
        if (sid !== undefined && sid !== x.sid) throw new ForbiddenException('sessionid khác phiên đang mở');
        if ([V.launched, V.satisfied, V.waived].includes(s.verb.id)) throw new ForbiddenException('Chỉ hệ thống mới ghi được động từ này');
      }
    }
    const id = s.id ?? newId();
    const now = new Date();
    const full = {
      ...s, id, timestamp: s.timestamp ?? now.toISOString(), stored: now.toISOString(), version: s.version ?? XAPI_VERSION,
      authority: { objectType: 'Agent', name: who.kind === 'client' ? who.client.name : 'cmi5', account: { homePage: webOrigin(), name: who.kind === 'client' ? `lrs-client:${who.client.key}` : 'cmi5' } },
    };
    if (s.verb.id === V.voided) {
      // Chỉ hủy được statement của chính mình: phiên cmi5 hủy statement của đúng người học đó, khóa LRS hủy statement nó đã ghi
      const target = await this.prisma.xapiStatement.findUnique({ where: { id: s.object.id }, select: { agentKey: true, clientId: true, userId: true } });
      if (target) {
        const mine = who.kind === 'cmi5' ? target.agentKey === who.s.actorKey && target.userId === who.s.u : target.clientId === who.client.id;
        if (!mine) throw new ForbiddenException('Không được hủy statement của người khác');
      }
    }
    const old = await this.prisma.xapiStatement.findUnique({ where: { id } });
    if (old) {
      // jsonb đổi thứ tự khóa: so sánh theo dạng chuẩn (khóa sắp xếp), bỏ các trường do LRS gán
      const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
      const strip = (o: any) => JSON.stringify(canon({ ...o, stored: undefined, authority: undefined, timestamp: s.timestamp ? o.timestamp : undefined, version: undefined }));
      if (strip(old.statement) !== strip(full)) throw new ConflictException('Đã có statement cùng id với nội dung khác');
      return id;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.xapiStatement.create({ data: { id, statement: full as any, verbId: s.verb.id, activityId, agentKey: ak, registration: isUuid(reg) ? reg : null, userId: who.kind === 'cmi5' ? who.s.u : null, clientId: who.kind === 'client' ? who.client.id : null } });
      if (s.verb.id === V.voided) await tx.xapiStatement.updateMany({ where: { id: s.object.id, verbId: { not: V.voided } }, data: { voided: true } });
      if (who.kind === 'cmi5' && activityId === who.s.activityId) await this.cmi5Outcome(tx, who, s);
    });
    return id;
  }

  /** Kết quả AU: completed, passed, failed, terminated. Xét moveOn để ghi hoàn thành bài; ghi statement satisfied. */
  private async cmi5Outcome(tx: any, who: { s: Cmi5Session; token: string }, s: any) {
    const x = who.s;
    const a = await tx.packageAttempt.findUnique({ where: { userId_lessonId: { userId: x.u, lessonId: x.l } } });
    if (!a || a.registration !== x.reg) return;
    let { completion, success, scorePercent, totalSec } = a;
    const scaled = s.result?.score?.scaled;
    if (s.verb.id === V.completed) completion = 'completed';
    if (s.verb.id === V.passed || s.verb.id === V.failed) {
      success = s.verb.id === V.passed ? 'passed' : (success === 'passed' ? 'passed' : 'failed');
      if (typeof scaled === 'number') scorePercent = Math.max(scorePercent ?? 0, Math.round(Math.max(0, scaled) * 100));
    }
    if (s.verb.id === V.terminated || s.verb.id === V.abandoned) {
      totalSec += Math.round(Math.min(isoSeconds(s.result?.duration), 12 * 3600));
      x.ended = true;
      await saveSession(this.redis, who.token, x);
    }
    const before = moveOnMet(x.moveOn, a.completion, a.success);
    const done = moveOnMet(x.moveOn, completion, success);
    const changed = completion !== a.completion || success !== a.success || scorePercent !== a.scorePercent;
    await tx.packageAttempt.update({ where: { id: a.id }, data: { completion, success, scorePercent, totalSec } });
    if (!changed || !x.v) return;
    if (scorePercent !== null || success) {
      await applyResult(tx, this.outbox, { userId: x.u, courseId: x.c, lessonId: x.l, versionId: x.v, title: x.title, scorePercent: scorePercent ?? (success === 'passed' ? 100 : 0), passed: done, extensions: { packageId: x.k, standard: 'CMI5', registration: x.reg } });
    } else if (done) {
      await tx.lessonProgress.upsert({ where: { userId_lessonId: { userId: x.u, lessonId: x.l } }, update: { completedAt: new Date() }, create: { userId: x.u, lessonId: x.l, completedAt: new Date() } });
      await recordEvent(tx, { userId: x.u, verb: 'completed', objectType: 'lesson', objectId: x.l, objectName: x.title, courseId: x.c, versionId: x.v, result: { completion: true } });
      await checkCompletion(tx, this.outbox, x.u, x.c);
    }
    if (done && !before) await tx.xapiStatement.create({ data: lmsStatement(x, V.satisfied, 'satisfied') });
  }

  // ─── State API và Agent Profile API ───
  private docWhere(who: Caller, kind: string, q: Record<string, string>, needId: boolean) {
    let agent: any;
    try { agent = JSON.parse(q.agent ?? ''); } catch { throw new BadRequestException('agent không phải JSON hợp lệ'); }
    const ak = agentKey(agent);
    if (!ak) throw new BadRequestException('agent cần đúng một định danh');
    const activityId = kind === 'state' ? q.activityId : '';
    if (kind === 'state' && !isIri(activityId)) throw new BadRequestException('Cần activityId là IRI');
    const docId = kind === 'state' ? q.stateId : q.profileId;
    if (needId && !docId) throw new BadRequestException(kind === 'state' ? 'Cần stateId' : 'Cần profileId');
    if (q.registration && !isUuid(q.registration)) throw new BadRequestException('registration phải là UUID');
    if (who.kind === 'cmi5') {
      if (ak !== who.s.actorKey) throw new ForbiddenException('Chỉ đọc, ghi được dữ liệu của chính người học');
      if (kind === 'state' && activityId !== who.s.activityId) throw new ForbiddenException('Chỉ đọc, ghi được trạng thái của AU đang mở');
    } else if (!who.read && !who.write) throw new ForbiddenException();
    return { kind, activityId, agentKey: ak, registration: q.registration ?? '', docId };
  }

  private async rawBody(req: Request): Promise<{ type: string; body: Buffer }> {
    const type = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0];
    if (req.body !== undefined && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && /json/.test(type)) return { type, body: Buffer.from(JSON.stringify(req.body)) };
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req as any) { n += c.length; if (n > 1024 * 1024) throw new BadRequestException('Tài liệu lớn hơn 1 MB'); chunks.push(c); }
    return { type, body: Buffer.concat(chunks) };
  }

  @Public() @Get('xapi/activities/state')
  getState(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) { return this.getDoc('state', req, res, q); }
  @Public() @NoCsrf() @Put('xapi/activities/state')
  putState(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) { return this.putDoc('state', req, res, q, false); }
  @Public() @NoCsrf() @Post('xapi/activities/state')
  postState(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) { return this.putDoc('state', req, res, q, true); }
  @Public() @NoCsrf() @Delete('xapi/activities/state')
  delState(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) { return this.delDoc('state', req, res, q); }
  @Public() @Get('xapi/agents/profile')
  getProfile(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) { return this.getDoc('agent-profile', req, res, q); }
  @Public() @NoCsrf() @Put('xapi/agents/profile')
  putProfile(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, string>) { return this.putDoc('agent-profile', req, res, q, false); }

  private async getDoc(kind: string, req: Request, res: Response, q: Record<string, string>) {
    const who = await this.caller(req, res);
    const w = this.docWhere(who, kind, q, false);
    if (who.kind === 'client' && !who.read) throw new ForbiddenException('Khóa này không được đọc');
    if (!w.docId) {
      const ids = await this.prisma.xapiDocument.findMany({ where: { kind, activityId: w.activityId, agentKey: w.agentKey, registration: w.registration }, select: { docId: true } });
      return res.json(ids.map((d) => d.docId));
    }
    const d = await this.prisma.xapiDocument.findUnique({ where: { kind_activityId_agentKey_registration_docId: w as any } });
    if (!d) throw new NotFoundException('Không có tài liệu này');
    res.setHeader('Content-Type', d.contentType);
    res.setHeader('ETag', `"${sha(Buffer.from(d.body).toString('base64'))}"`);
    res.send(Buffer.from(d.body));
  }

  private async putDoc(kind: string, req: Request, res: Response, q: Record<string, string>, merge: boolean) {
    const who = await this.caller(req, res);
    if (who.kind === 'client' && !who.write) throw new ForbiddenException('Khóa này không được ghi');
    const w = this.docWhere(who, kind, q, true);
    // LMS.LaunchData do hệ thống ghi; AU chỉ được đọc (cmi5 mục 10.2.1)
    if (who.kind === 'cmi5' && w.docId === 'LMS.LaunchData') throw new ForbiddenException('LMS.LaunchData chỉ đọc');
    let { type, body } = await this.rawBody(req);
    if (merge) {
      const old = await this.prisma.xapiDocument.findUnique({ where: { kind_activityId_agentKey_registration_docId: w as any } });
      if (old) {
        if (!/json/.test(old.contentType) || !/json/.test(type)) throw new BadRequestException('Chỉ gộp được tài liệu JSON');
        try { body = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(old.body).toString()), ...JSON.parse(body.toString()) })); } catch { throw new BadRequestException('Tài liệu không phải JSON hợp lệ'); }
      }
    }
    await this.prisma.xapiDocument.upsert({ where: { kind_activityId_agentKey_registration_docId: w as any }, update: { body: new Uint8Array(body), contentType: type }, create: { id: newId(), ...w, body: new Uint8Array(body), contentType: type } });
    res.status(204).end();
  }

  private async delDoc(kind: string, req: Request, res: Response, q: Record<string, string>) {
    const who = await this.caller(req, res);
    if (who.kind === 'client' && !who.write) throw new ForbiddenException();
    const w = this.docWhere(who, kind, q, false);
    if (who.kind === 'cmi5' && w.docId === 'LMS.LaunchData') throw new ForbiddenException('LMS.LaunchData chỉ đọc');
    await this.prisma.xapiDocument.deleteMany({ where: { kind, activityId: w.activityId, agentKey: w.agentKey, registration: w.registration, ...(w.docId ? { docId: w.docId } : {}) } });
    res.status(204).end();
  }

  // ─── Quản trị: khóa LRS, trạng thái chuyển tiếp ───
  @Roles('ADMIN') @Get('admin/lrs')
  async lrsInfo() {
    const [clients, pending, statements] = await Promise.all([
      this.prisma.lrsClient.findMany({ orderBy: { createdAt: 'desc' } }),
      process.env.XAPI_FORWARD_ENDPOINT ? this.prisma.learningEvent.count({ where: { forwardedAt: null } }) : Promise.resolve(0),
      this.prisma.xapiStatement.count(),
    ]);
    const lastFwd = await this.prisma.learningEvent.findFirst({ where: { forwardedAt: { not: null } }, orderBy: { forwardedAt: 'desc' }, select: { forwardedAt: true } });
    return {
      endpoint: `${process.env.CONTENT_ORIGIN ?? 'http://localhost:4000'}/xapi/`, statements,
      forward: { configured: !!process.env.XAPI_FORWARD_ENDPOINT, endpoint: process.env.XAPI_FORWARD_ENDPOINT || null, pending, lastAt: lastFwd?.forwardedAt ?? null },
      clients: clients.map((c) => ({ id: c.id, name: c.name, key: c.key, canRead: c.canRead, canWrite: c.canWrite, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt, revokedAt: c.revokedAt })),
    };
  }

  @Roles('ADMIN') @Post('admin/lrs/clients')
  async newClient(@Body() dto: ClientDto, @CurrentUser() u: AuthUser) {
    const key = `lrs_${randomBytes(9).toString('base64url')}`, secret = randomBytes(24).toString('base64url');
    const c = await this.prisma.lrsClient.create({ data: { id: newId(), name: dto.name, key, secretHash: sha(secret), canRead: dto.canRead, canWrite: dto.canWrite, createdById: u.id } });
    await this.audit.log(u, 'lrs.client.create', 'LrsClient', c.id, { name: dto.name, canRead: dto.canRead, canWrite: dto.canWrite });
    // Mật khẩu chỉ hiện một lần
    return { id: c.id, key, secret };
  }

  @Roles('ADMIN') @Post('admin/lrs/clients/:id/revoke')
  async revoke(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.prisma.lrsClient.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.log(u, 'lrs.client.revoke', 'LrsClient', id, {});
    return { ok: true };
  }
}

/** Statement do hệ thống (LMS) ghi trong phiên cmi5: launched, satisfied. */
export function lmsStatement(x: Cmi5Session, verbId: string, name: string, extra: any = {}) {
  const id = newId(), now = new Date().toISOString();
  const statement = {
    id, actor: x.actor, verb: { id: verbId, display: { 'en-US': name } },
    object: { objectType: 'Activity', id: x.activityId },
    context: { registration: x.reg, contextActivities: { category: [{ id: CMI5_CATEGORY }, ...(verbId === V.satisfied ? [{ id: CMI5_MOVEON }] : [])] }, extensions: { [CMI5_SESSION_EXT]: x.sid } },
    timestamp: now, stored: now, version: XAPI_VERSION, authority: { objectType: 'Agent', name: 'Học Viện LMS', account: { homePage: webOrigin(), name: 'lms' } }, ...extra,
  };
  return { id, statement, verbId, activityId: x.activityId, agentKey: x.actorKey, registration: x.reg, userId: x.u };
}
