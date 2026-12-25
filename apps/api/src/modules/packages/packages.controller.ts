import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, NotFoundException, Param, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Request, Response } from 'express';
import { storage } from '../../adapters/storage.js';
import { CurrentUser, NoCsrf, Public, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { OutboxService } from '../../common/outbox.service.js';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { newFetchCode } from '../xapi/cmi5.js';
import { lmsStatement } from '../xapi/lrs.controller.js';
import { agentKey, moveOnMet, V } from '../xapi/xapi.js';
import { courseForEdit } from '../../common/ownership.js';
import { recordEvent } from '../../common/learning-record.js';
import { allLessons, type VContent } from '../catalog/version.js';
import { applyResult } from '../assessment/gradebook.js';
import { checkCompletion } from '../learning/completion.js';
import { contentType, PackageError, parsePackage, safePath } from './manifest.js';
import { deriveStatus, initialValues, parseDuration, persistent, sanitize, type Ver } from './runtime.js';
import { contentOrigin, issueTicket, readTicket, webOrigin, type PkgTicket } from './token.js';
import { wrapperPage } from './page.js';
import { withImportSlot } from '../../common/zip-limits.js';
import { LibraryError } from '../library/dspace.js';
import { LibraryService } from '../library/library.service.js';

const MAX_UPLOAD = 500 * 1024 * 1024;

/** Đầu trang cho mọi phản hồi ở miền nội dung: chỉ cho trang học (và chính miền nội dung) nhúng; không gửi đường dẫn có vé đi nơi khác. */
function contentHeaders(res: Response, extraCsp = '') {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${webOrigin()}${extraCsp}`);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'private, no-store');
}

@Controller()
export class PackagesController {
  constructor(private prisma: PrismaService, private audit: AuditService, private outbox: OutboxService, private redis: RedisService, private library: LibraryService) {}

  // ─── Giảng viên: tải gói lên bài ───

  /** Tải gói SCORM 1.2, SCORM 2004 hoặc cmi5 (.zip) và gắn vào bài. Gói cũ giữ nguyên cho các phiên bản đã xuất bản. */
  @Roles('INSTRUCTOR') @Post('admin/lessons/:id/package')
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: MAX_UPLOAD } }))
  async upload(@Param('id') id: string, @UploadedFile() file: { path: string; originalname: string; size: number } | undefined, @CurrentUser() u: AuthUser) {
    try {
      if (!file) throw new BadRequestException('Chưa chọn tệp .zip');
      return await this.importZip(id, file.path, Buffer.from(file.originalname, 'latin1').toString('utf8'), u, 'package.upload');
    } finally {
      if (file) await rm(file.path, { force: true });
    }
  }

  /**
   * Nhập gói từ thư viện số: thư viện chỉ lưu gói (.zip), LMS chạy. Máy chủ tự tìm tệp .zip mở công khai của tài liệu
   * (không nhận địa chỉ từ trình duyệt), tải về từ máy chủ thư viện đã cấu hình rồi đi qua đúng đường nhập như tải lên.
   */
  @Roles('INSTRUCTOR') @Throttle({ default: { limit: 6, ttl: 60_000 } }) @Post('admin/lessons/:id/package-from-library')
  async fromLibrary(@Param('id') id: string, @Body() body: { itemId?: string }, @CurrentUser() u: AuthUser) {
    const itemId = String(body?.itemId ?? '').trim();
    if (!itemId || itemId.length > 300) throw new BadRequestException('Thiếu mã tài liệu');
    const l = await this.prisma.lesson.findUnique({ where: { id }, include: { section: true } });
    if (!l || l.deletedAt) throw new NotFoundException('Không tìm thấy bài học');
    await courseForEdit(this.prisma, u, l.section.courseId);
    if (l.kind !== 'PACKAGE') throw new BadRequestException('Bài này không phải bài gói nội dung');
    const dl = await this.library.downloadPackage(itemId, MAX_UPLOAD).catch((e) => { if (e instanceof LibraryError) throw new BadRequestException(e.message); throw e; });
    try {
      return await this.importZip(id, dl.path, dl.name, u, 'package.import_library', { itemId });
    } finally {
      await rm(dl.path, { force: true });
    }
  }

  private async importZip(id: string, path: string, name: string, u: AuthUser, action: string, extra: Record<string, unknown> = {}) {
    const l = await this.prisma.lesson.findUnique({ where: { id }, include: { section: true } });
    if (!l || l.deletedAt) throw new NotFoundException('Không tìm thấy bài học');
    await courseForEdit(this.prisma, u, l.section.courseId);
    if (l.kind !== 'PACKAGE') throw new BadRequestException('Bài này không phải bài gói nội dung');
    const pkgId = newId();
    // Mỗi tiến trình chỉ giải nén một gói một lúc; dung lượng giải nén thật đã được đếm trong parsePackage
    const p = await withImportSlot(async () => {
      let parsed;
      try { parsed = await parsePackage(await readFile(path)); } catch (e) { if (e instanceof PackageError) throw new BadRequestException(e.message); throw e; }
      for (const f of parsed.files) await storage().put(`packages/${pkgId}/${f.path}`, await f.entry.async('nodebuffer'), contentType(f.path));
      return parsed;
    });
    const pkg = await this.prisma.contentPackage.create({
      data: {
        id: pkgId, courseId: l.section.courseId, standard: p.standard, title: p.title.slice(0, 300), launch: p.launch.slice(0, 1000),
        auId: p.auId ?? null, moveOn: p.moveOn ?? null, masteryScore: p.masteryScore ?? null, filename: name.slice(0, 255),
        fileCount: p.files.length, sizeBytes: BigInt(p.sizeBytes), createdById: u.id,
      },
    });
    await this.prisma.lesson.update({ where: { id }, data: { packageId: pkg.id } });
    await this.prisma.course.update({ where: { id: l.section.courseId }, data: { hasDraftChanges: true } });
    await this.audit.log(u, action, 'ContentPackage', pkg.id, { lessonId: id, standard: p.standard, files: p.files.length, ...extra });
    return { ...this.packageView(pkg), warnings: p.warnings };
  }

  packageView(p: any) {
    return { id: p.id, standard: p.standard, title: p.title, launch: p.launch, auId: p.auId, moveOn: p.moveOn, masteryScore: p.masteryScore, filename: p.filename, fileCount: p.fileCount, sizeBytes: Number(p.sizeBytes), createdAt: p.createdAt };
  }

  @Roles('INSTRUCTOR') @Get('admin/lessons/:id/package')
  async current(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const l = await this.prisma.lesson.findUnique({ where: { id }, include: { section: true } });
    if (!l) throw new NotFoundException();
    await courseForEdit(this.prisma, u, l.section.courseId);
    const p = l.packageId ? await this.prisma.contentPackage.findUnique({ where: { id: l.packageId } }) : null;
    // Xem thử: vé chỉ đọc, không ghi tiến độ
    const preview = p && p.standard !== 'CMI5' ? `${contentOrigin()}/pkg/${issueTicket({ u: u.id, l: id, c: l.section.courseId, k: p.id, v: null, r: 1 }, 3600)}/` : null;
    return { package: p ? this.packageView(p) : null, previewUrl: preview };
  }

  // ─── Miền nội dung: trang bọc, dữ liệu, tệp trong gói ───

  private ticket(tok: string): PkgTicket {
    const t = readTicket(tok);
    if (!t) throw new ForbiddenException('Phiên mở bài đã hết hạn. Hãy mở lại bài từ trang học.');
    return t;
  }

  private async pkg(t: PkgTicket) {
    const p = await this.prisma.contentPackage.findUnique({ where: { id: t.k } });
    if (!p) throw new NotFoundException();
    return p;
  }

  private async lessonCfg(t: PkgTicket) {
    if (!t.v) return { graded: false, passPercent: null as number | null, title: '' };
    const v = await this.prisma.courseVersion.findUnique({ where: { id: t.v } });
    const l = v && allLessons(v.content as unknown as VContent).find((x) => x.id === t.l);
    if (!l?.package || l.package.id !== t.k) throw new ForbiddenException('Bài này đã đổi nội dung. Hãy mở lại bài từ trang học.');
    return { graded: !!l.package.graded, passPercent: l.package.passPercent ?? null, title: l.title };
  }

  @Public() @SkipThrottle() @Get('pkg/:tok/')
  async wrapper(@Param('tok') tok: string, @Res() res: Response) {
    const t = this.ticket(tok);
    const p = await this.pkg(t);
    if (p.standard === 'CMI5') throw new NotFoundException();
    const nonce = randomBytes(16).toString('base64');
    contentHeaders(res, `; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-src 'self'; default-src 'self'`);
    res.type('html').send(wrapperPage({ standard: p.standard as Ver, title: p.title, parentOrigin: webOrigin(), nonce, base: `/pkg/${tok}/` }));
  }

  @Public() @SkipThrottle() @Get('pkg/:tok/init')
  async init(@Param('tok') tok: string, @Res() res: Response) {
    const t = this.ticket(tok);
    const p = await this.pkg(t);
    const user = await this.prisma.user.findUnique({ where: { id: t.u }, select: { id: true, fullName: true } });
    if (!user) throw new ForbiddenException();
    const cfg = await this.lessonCfg(t);
    let a = t.r ? null : await this.prisma.packageAttempt.findUnique({ where: { userId_lessonId: { userId: t.u, lessonId: t.l } } });
    if (!t.r && (!a || a.packageId !== p.id)) {
      // Lần đầu (hoặc giảng viên thay gói): bắt đầu dữ liệu mới
      a = await this.prisma.$transaction(async (tx) => {
        const x = await tx.packageAttempt.upsert({
          where: { userId_lessonId: { userId: t.u, lessonId: t.l } },
          update: { packageId: p.id, versionId: t.v, cmi: {}, completion: null, success: null, scorePercent: null, totalSec: 0, sessions: 0 },
          create: { id: newId(), userId: t.u, lessonId: t.l, courseId: t.c, packageId: p.id, versionId: t.v, registration: newId() },
        });
        await recordEvent(tx, { userId: t.u, verb: 'attempted', objectType: 'lesson', objectId: t.l, objectName: cfg.title || p.title, courseId: t.c, versionId: t.v, result: { extensions: { packageId: p.id, standard: p.standard } } });
        return x;
      });
    }
    const saved = (a?.cmi ?? {}) as Record<string, string>;
    const exitKey = p.standard === 'SCORM12' ? 'cmi.core.exit' : 'cmi.exit';
    const entry = !a || !a.sessions ? 'ab-initio' : saved[exitKey] === 'suspend' || saved['__exit'] === 'suspend' ? 'resume' : '';
    const mastery = cfg.passPercent ?? (p.masteryScore !== null ? Math.round(p.masteryScore * 100) : null);
    contentHeaders(res);
    res.json({
      title: p.title, launch: p.launch, review: !!t.r,
      values: initialValues(p.standard as Ver, saved, { learnerId: t.u, learnerName: user.fullName, entry: entry as any, totalSec: a?.totalSec ?? 0, credit: !t.r, mastery: cfg.graded ? mastery : null, review: !!t.r }),
    });
  }

  /** Lưu dữ liệu (Commit, Terminate). Máy chủ tự tính trạng thái, điểm; ghi hoàn thành bài và nhật ký khi có thay đổi. */
  @Public() @NoCsrf() @Throttle({ default: { limit: 120, ttl: 60_000 } }) @Post('pkg/:tok/commit')
  async commit(@Param('tok') tok: string, @Body() body: { values?: Record<string, unknown>; finish?: boolean; elapsedSec?: number }, @Res() res: Response) {
    const t = this.ticket(tok);
    contentHeaders(res);
    if (t.r) return res.json({ review: true });
    const p = await this.pkg(t);
    if (p.standard === 'CMI5') throw new NotFoundException();
    const v = p.standard as Ver;
    const cfg = await this.lessonCfg(t);
    const vals = sanitize(v, body?.values ?? {});
    const out = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PackageAttempt" WHERE "userId" = ${t.u}::uuid AND "lessonId" = ${t.l}::uuid FOR UPDATE`;
      const a = await tx.packageAttempt.findUnique({ where: { userId_lessonId: { userId: t.u, lessonId: t.l } } });
      if (!a || a.packageId !== p.id) throw new ForbiddenException('Hãy mở lại bài từ trang học');
      const cmi = { ...(a.cmi as Record<string, string>), ...vals };
      const st = deriveStatus(v, cmi, cfg.passPercent);
      // Thời gian học: cộng một lần khi kết thúc phiên; ưu tiên session_time của nội dung, không quá thời gian đo được + 60 giây
      let totalSec = a.totalSec, sessions = a.sessions;
      if (body?.finish) {
        const measured = Math.max(0, Math.min(Number(body.elapsedSec) || 0, 12 * 3600));
        const reported = parseDuration(vals[v === 'SCORM12' ? 'cmi.core.session_time' : 'cmi.session_time']);
        totalSec += Math.round(reported ? Math.min(reported, measured + 60) : measured);
        sessions += 1;
      }
      const keep = persistent(cmi);
      const exit = vals[v === 'SCORM12' ? 'cmi.core.exit' : 'cmi.exit'];
      if (exit !== undefined) keep['__exit'] = exit;
      const changed = st.completion !== a.completion || st.success !== a.success || st.score !== a.scorePercent;
      await tx.packageAttempt.update({ where: { id: a.id }, data: { cmi: keep, completion: st.completion, success: st.success, scorePercent: st.score, totalSec, sessions } });
      let completedCourse = false;
      if (changed && t.v) {
        const duration = `PT${totalSec}S`;
        if (st.score !== null || st.success) {
          completedCourse = await applyResult(tx, this.outbox, {
            userId: t.u, courseId: t.c, lessonId: t.l, versionId: t.v, title: cfg.title, scorePercent: st.score ?? (st.success === 'passed' ? 100 : 0), passed: st.done, duration,
            extensions: { packageId: p.id, standard: p.standard },
          });
        } else if (st.done) {
          await tx.lessonProgress.upsert({ where: { userId_lessonId: { userId: t.u, lessonId: t.l } }, update: { completedAt: new Date() }, create: { userId: t.u, lessonId: t.l, completedAt: new Date() } });
          await recordEvent(tx, { userId: t.u, verb: 'completed', objectType: 'lesson', objectId: t.l, objectName: cfg.title, courseId: t.c, versionId: t.v, result: { completion: true, duration, extensions: { packageId: p.id } } });
          completedCourse = await checkCompletion(tx, this.outbox, t.u, t.c);
        }
      }
      return { completion: st.completion, success: st.success, scorePercent: st.score, done: st.done, completedCourse };
    });
    res.json(out);
  }

  /**
   * Mở AU cmi5 (cmi5 mục 8): ghi LMS.LaunchData, ghi statement launched, tạo mã fetch dùng một lần,
   * rồi chuyển tới AU kèm endpoint, fetch, actor, registration, activityId.
   */
  @Public() @SkipThrottle() @Get('pkg/:tok/cmi5')
  async cmi5Launch(@Param('tok') tok: string, @Res() res: Response) {
    const t = this.ticket(tok);
    if (t.r) throw new ForbiddenException('Gói cmi5 cần mở từ trang học');
    const p = await this.pkg(t);
    if (p.standard !== 'CMI5' || !p.auId) throw new NotFoundException();
    const cfg = await this.lessonCfg(t);
    const actor = { objectType: 'Agent', account: { homePage: webOrigin(), name: t.u } };
    const a = await this.prisma.$transaction(async (tx) => {
      let a = await tx.packageAttempt.findUnique({ where: { userId_lessonId: { userId: t.u, lessonId: t.l } } });
      if (!a || a.packageId !== p.id) {
        a = await tx.packageAttempt.upsert({
          where: { userId_lessonId: { userId: t.u, lessonId: t.l } },
          update: { packageId: p.id, versionId: t.v, registration: newId(), cmi: {}, completion: null, success: null, scorePercent: null, totalSec: 0, sessions: 0 },
          create: { id: newId(), userId: t.u, lessonId: t.l, courseId: t.c, packageId: p.id, versionId: t.v, registration: newId() },
        });
        await recordEvent(tx, { userId: t.u, verb: 'attempted', objectType: 'lesson', objectId: t.l, objectName: cfg.title || p.title, courseId: t.c, versionId: t.v, result: { extensions: { packageId: p.id, standard: 'CMI5' } } });
      }
      return tx.packageAttempt.update({ where: { id: a.id }, data: { sessions: { increment: 1 } } });
    });
    const mastery = cfg.graded ? (cfg.passPercent ?? null) : null;
    const s = {
      u: t.u, l: t.l, c: t.c, k: p.id, v: t.v, reg: a.registration, sid: newId(), activityId: p.auId, actor, actorKey: agentKey(actor)!,
      title: cfg.title || p.title, moveOn: p.moveOn ?? 'CompletedOrPassed', mastery: mastery !== null ? mastery / 100 : p.masteryScore, graded: cfg.graded, passPercent: cfg.passPercent ?? 80,
    };
    const launchData = {
      contextTemplate: { extensions: { 'https://w3id.org/xapi/cmi5/context/extensions/sessionid': s.sid } },
      launchMode: 'Normal', launchMethod: 'AnyWindow', moveOn: s.moveOn, returnURL: `${webOrigin()}/learn`, ...(s.mastery !== null && s.mastery !== undefined ? { masteryScore: s.mastery } : {}),
    };
    const docKey = { kind: 'state', activityId: s.activityId, agentKey: s.actorKey, registration: s.reg, docId: 'LMS.LaunchData' };
    const body = new Uint8Array(Buffer.from(JSON.stringify(launchData)));
    await this.prisma.$transaction(async (tx) => {
      await tx.xapiDocument.upsert({ where: { kind_activityId_agentKey_registration_docId: docKey }, update: { body, contentType: 'application/json' }, create: { id: newId(), ...docKey, body, contentType: 'application/json' } });
      await tx.xapiStatement.create({ data: lmsStatement(s, V.launched, 'launched') });
      // moveOn = NotApplicable: AU được tính là đạt ngay khi mở
      if (moveOnMet(s.moveOn, null, null) && t.v && !(await tx.lessonProgress.findFirst({ where: { userId: t.u, lessonId: t.l, completedAt: { not: null } } }))) {
        await tx.lessonProgress.upsert({ where: { userId_lessonId: { userId: t.u, lessonId: t.l } }, update: { completedAt: new Date() }, create: { userId: t.u, lessonId: t.l, completedAt: new Date() } });
        await recordEvent(tx, { userId: t.u, verb: 'completed', objectType: 'lesson', objectId: t.l, objectName: s.title, courseId: t.c, versionId: t.v, result: { completion: true } });
        await tx.xapiStatement.create({ data: lmsStatement(s, V.satisfied, 'satisfied') });
        await checkCompletion(tx, this.outbox, t.u, t.c);
      }
    });
    const code = await newFetchCode(this.redis, s);
    const o = contentOrigin();
    const q = new URLSearchParams({ endpoint: `${o}/xapi/`, fetch: `${o}/xapi/cmi5/fetch/${code}`, actor: JSON.stringify(actor), registration: s.reg, activityId: s.activityId });
    contentHeaders(res);
    res.redirect(302, `/pkg/${tok}/c/${p.launch}${p.launch.includes('?') ? '&' : '?'}${q.toString()}`);
  }

  /** Tệp trong gói. Đường dẫn được chuẩn hóa, không ra ngoài thư mục của gói. */
  @Public() @SkipThrottle() @Get('pkg/:tok/c/*path')
  async file(@Param('tok') tok: string, @Req() req: Request, @Res() res: Response) {
    const t = this.ticket(tok);
    const raw = (req.params as any).path;
    const rel = safePath(decodeURIComponent(Array.isArray(raw) ? raw.join('/') : String(raw ?? '')));
    if (!rel) throw new NotFoundException();
    const key = `packages/${t.k}/${rel}`;
    if (!(await storage().exists(key))) throw new NotFoundException('Không có tệp này trong gói');
    contentHeaders(res);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.type(contentType(rel));
    (await storage().get(key)).pipe(res);
  }
}

/** Vé mở bài gói nội dung cho người học (dùng ở trang học). */
export function launchUrl(t: Omit<PkgTicket, 'x'>) {
  return `${contentOrigin()}/pkg/${issueTicket(t)}/`;
}
