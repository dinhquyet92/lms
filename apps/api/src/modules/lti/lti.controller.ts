import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUrl, IsUUID, MaxLength, MinLength } from 'class-validator';
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { CurrentUser, NoCsrf, Public, Roles, SESSION_COOKIE, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { jwks, toolKey } from '../../common/tool-key.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { webOrigin } from '../packages/token.js';
import { C, SCOPES } from './claims.js';
import { platformToken } from './services.js';
import { assertSafeUrl, OutboundError, onPlatformHost, platformHosts, safeFetch } from '../../common/outbound.js';

class PlatformDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsUrl({ require_tld: false }) issuer: string;
  @IsString() @MinLength(1) @MaxLength(255) clientId: string;
  @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) deploymentIds: string[];
  @IsUrl({ require_tld: false }) authLoginUrl: string;
  @IsUrl({ require_tld: false }) authTokenUrl: string;
  @IsUrl({ require_tld: false }) jwksUrl: string;
  /** Các khóa nền tảng này được mở; để trống thì chưa mở khóa nào */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) allowedCourseIds?: string[];
}
class PlatformPatchDto {
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) allowedCourseIds?: string[];
}
class LoginQuery {
  @IsOptional() @IsString() iss?: string; @IsOptional() @IsString() login_hint?: string; @IsOptional() @IsString() target_link_uri?: string;
  @IsOptional() @IsString() lti_message_hint?: string; @IsOptional() @IsString() client_id?: string; @IsOptional() @IsString() lti_deployment_id?: string;
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const remoteJwks = (url: string) => { let j = jwksCache.get(url); if (!j) { j = createRemoteJWKSet(new URL(url), { timeoutDuration: 10_000 }); jwksCache.set(url, j); } return j; };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const launchUrl = () => `${webOrigin()}/api/lti/launch`;
const isStaff = (roles: string[]) => roles.some((r) => /#(Instructor|Administrator|ContentDeveloper|TeachingAssistant)$/.test(r) || /membership#Instructor/.test(r));

/**
 * LTI 1.3 Core và Advantage, vai trò công cụ (Tool): nền tảng như Moodle, Canvas mở khóa học của hệ thống
 * (đăng nhập OIDC do bên thứ ba khởi tạo), chọn khóa bằng Deep Linking, nhận điểm (AGS), đồng bộ danh sách lớp (NRPS).
 */
@Controller()
export class LtiController {
  constructor(private prisma: PrismaService, private redis: RedisService, private enroll: EnrollmentService, private identity: IdentityService, private audit: AuditService) {}

  @Public() @Get('lti/jwks')
  async keys() { return jwks(this.prisma, 'lti'); }

  /** Bước 1: nền tảng gọi đăng nhập; công cụ tạo state, nonce rồi chuyển về trang xác thực của nền tảng. */
  @Public() @NoCsrf() @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Get('lti/login')
  loginGet(@Query() q: LoginQuery, @Res() res: Response) { return this.login(q, res); }
  @Public() @NoCsrf() @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Post('lti/login')
  loginPost(@Body() b: LoginQuery, @Query() q: LoginQuery, @Res() res: Response) { return this.login({ ...q, ...b }, res); }

  private async login(q: LoginQuery, res: Response) {
    if (!q.iss || !q.login_hint || !q.target_link_uri) throw new BadRequestException('Thiếu iss, login_hint hoặc target_link_uri');
    const ps = await this.prisma.ltiPlatform.findMany({ where: { issuer: q.iss, active: true, ...(q.client_id ? { clientId: q.client_id } : {}) } });
    if (ps.length !== 1) throw new ForbiddenException(ps.length ? 'Cần client_id để xác định nền tảng' : 'Nền tảng chưa được đăng ký');
    const p = ps[0];
    if (q.lti_deployment_id && p.deploymentIds.length && !p.deploymentIds.includes(q.lti_deployment_id)) throw new ForbiddenException('Mã triển khai (deployment) chưa được đăng ký');
    const state = randomBytes(24).toString('base64url'), nonce = randomBytes(24).toString('base64url');
    await this.redis.set(`lms:lti:state:${state}`, JSON.stringify({ platformId: p.id, nonce }), 'EX', 600);
    const u = new URL(p.authLoginUrl);
    for (const [k, v] of Object.entries({
      scope: 'openid', response_type: 'id_token', response_mode: 'form_post', prompt: 'none', client_id: p.clientId, redirect_uri: launchUrl(),
      login_hint: q.login_hint, state, nonce, ...(q.lti_message_hint ? { lti_message_hint: q.lti_message_hint } : {}),
    })) u.searchParams.set(k, v);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, u.toString());
  }

  /** Bước 2: nền tảng gửi id_token. Kiểm tra chữ ký (JWKS của nền tảng), iss, aud, hạn, nonce dùng một lần, deployment. */
  @Public() @NoCsrf() @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Post('lti/launch')
  async launch(@Body() b: { id_token?: string; state?: string }, @Req() req: Request, @Res() res: Response) {
    if (!b?.id_token || !b?.state) throw new BadRequestException('Thiếu id_token hoặc state');
    const st = await this.redis.getdel(`lms:lti:state:${b.state}`);
    if (!st) throw new UnauthorizedException('state không hợp lệ hoặc đã dùng');
    const { platformId, nonce } = JSON.parse(st);
    const p = await this.prisma.ltiPlatform.findUnique({ where: { id: platformId } });
    if (!p?.active) throw new ForbiddenException('Nền tảng đã bị tắt');
    try { await assertSafeUrl(p.jwksUrl, platformHosts(p)); } catch (e: any) { throw new ForbiddenException(`Địa chỉ JWKS của nền tảng không an toàn: ${e.message}`); }
    let claims: JWTPayload & Record<string, any>;
    try {
      ({ payload: claims } = await jwtVerify(b.id_token, remoteJwks(p.jwksUrl), { issuer: p.issuer, audience: p.clientId, algorithms: ['RS256', 'RS384', 'RS512', 'ES256'], clockTolerance: 60 }));
    } catch (e: any) { throw new UnauthorizedException(`id_token không hợp lệ: ${e.code ?? e.message}`); }
    if (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== p.clientId) throw new UnauthorizedException('azp không khớp client_id');
    if (claims.nonce !== nonce) throw new UnauthorizedException('nonce không khớp');
    if (!(await this.redis.set(`lms:lti:nonce:${p.id}:${nonce}`, '1', 'EX', 3600, 'NX'))) throw new UnauthorizedException('nonce đã dùng');
    if (claims[C.version] !== '1.3.0') throw new BadRequestException('Chỉ hỗ trợ LTI 1.3.0');
    const dep = String(claims[C.deployment] ?? '');
    if (!dep || (p.deploymentIds.length && !p.deploymentIds.includes(dep))) throw new ForbiddenException('Mã triển khai (deployment) chưa được đăng ký');
    if (!claims.sub) throw new BadRequestException('Thiếu sub (định danh người dùng)');
    const type = claims[C.messageType];
    const roles: string[] = Array.isArray(claims[C.roles]) ? claims[C.roles] : [];

    if (type === 'LtiDeepLinkingRequest') {
      const dl = claims[C.dl];
      if (!dl?.deep_link_return_url) throw new BadRequestException('Thiếu deep_link_return_url');
      if (!isStaff(roles)) throw new ForbiddenException('Chỉ giảng viên chọn được nội dung');
      const key = randomBytes(24).toString('base64url');
      await this.redis.set(`lms:lti:dl:${key}`, JSON.stringify({ platformId: p.id, dep, dl, iss: p.issuer, clientId: p.clientId, context: claims[C.context] ?? null }), 'EX', 1800);
      return res.redirect(303, `${webOrigin()}/api/lti/deep-link/${key}`);
    }
    if (type !== 'LtiResourceLinkRequest') throw new BadRequestException('Loại thông điệp LTI chưa hỗ trợ');
    const rl = claims[C.resourceLink];
    if (!rl?.id) throw new BadRequestException('Thiếu resource_link');

    // Khóa học: tham số custom course, liên kết đã lưu, hoặc đường dẫn đích /courses/<slug>
    const old = await this.prisma.ltiLink.findUnique({ where: { platformId_resourceLinkId: { platformId: p.id, resourceLinkId: String(rl.id) } } });
    const slugFrom = (u: unknown) => { try { const m = /\/(?:courses|learn)\/([a-z0-9-]+)/.exec(new URL(String(u)).pathname); return m?.[1]; } catch { return undefined; } };
    const slug = claims[C.custom]?.course ?? slugFrom(claims[C.target]);
    const course = slug ? await this.prisma.course.findUnique({ where: { slug: String(slug) } }) : old ? await this.prisma.course.findUnique({ where: { id: old.courseId } }) : null;
    if (!course?.publishedVersionId) throw new NotFoundException('Không xác định được khóa học đã xuất bản cho liên kết này');
    // Chỉ khóa quản trị đã mở cho nền tảng này; tham số custom do giáo viên trên nền tảng tự sửa được nên không đủ tin
    if (!p.allowedCourseIds.includes(course.id)) throw new ForbiddenException('Khóa học này chưa được mở cho nền tảng của bạn. Liên hệ quản trị hệ thống.');

    const ags = claims[C.ags], nrps = claims[C.nrps], ctx = claims[C.context];
    // Địa chỉ dịch vụ điểm, danh sách lớp chỉ nhận khi nằm trên máy của nền tảng đã đăng ký (chặn gọi vào mạng nội bộ)
    const hosts = platformHosts(p);
    const linkData = {
      deploymentId: dep, courseId: course.id, contextId: ctx?.id ? String(ctx.id) : null, contextTitle: ctx?.title ? String(ctx.title).slice(0, 300) : null,
      title: rl.title ? String(rl.title).slice(0, 300) : null, lineItemsUrl: onPlatformHost(ags?.lineitems, hosts), lineItemUrl: onPlatformHost(ags?.lineitem, hosts) ?? old?.lineItemUrl ?? null,
      agsScopes: Array.isArray(ags?.scope) ? ags.scope : [], membershipsUrl: onPlatformHost(nrps?.context_memberships_url, hosts),
    };
    const link = await this.prisma.ltiLink.upsert({ where: { platformId_resourceLinkId: { platformId: p.id, resourceLinkId: String(rl.id) } }, update: linkData, create: { id: newId(), platformId: p.id, resourceLinkId: String(rl.id), ...linkData } });
    const userId = await this.ensureUser(p, String(claims.sub), claims.name ?? [claims.given_name, claims.family_name].filter(Boolean).join(' '));
    await this.enroll.grant({ userId, courseId: course.id, source: 'LTI', sourceRef: link.id, orgId: course.orgId });
    await this.prisma.ltiGrade.upsert({ where: { linkId_userId: { linkId: link.id, userId } }, update: {}, create: { linkId: link.id, userId, sub: String(claims.sub) } });
    const { token, maxAgeMs } = await this.identity.createSession(userId, `LTI ${p.name}`.slice(0, 200));
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: maxAgeMs, path: '/' });
    await this.audit.log({ id: userId, role: 'LEARNER' } as any, 'lti.launch', 'LtiLink', link.id, { platform: p.name, course: course.slug });
    res.redirect(303, `${webOrigin()}/learn/${course.slug}`);
  }

  /** Tài khoản theo (nền tảng, sub). Email do nền tảng báo không dùng để gộp vào tài khoản có sẵn. */
  private async ensureUser(p: any, sub: string, name: string) {
    const ex = await this.prisma.ltiUser.findUnique({ where: { platformId_sub: { platformId: p.id, sub } } });
    if (ex) {
      if (name) await this.prisma.user.update({ where: { id: ex.userId }, data: { fullName: name.slice(0, 120) } }).catch(() => {});
      return ex.userId;
    }
    const id = newId();
    const h = createHash('sha256').update(`${p.id}|${sub}`).digest('hex').slice(0, 20);
    await this.prisma.$transaction([
      this.prisma.user.create({ data: { id, email: `lti-${h}@lti.invalid`, fullName: (name || `Học viên ${p.name}`).slice(0, 120), role: 'LEARNER' } }),
      this.prisma.ltiUser.create({ data: { platformId: p.id, sub, userId: id } }),
    ]);
    return id;
  }

  // ─── Deep Linking: giảng viên trên nền tảng chọn khóa học để gắn ───
  @Public() @Get('lti/deep-link/:key')
  async dlPage(@Param('key') key: string, @Res() res: Response) {
    const s = await this.redis.get(`lms:lti:dl:${key}`);
    if (!s) throw new NotFoundException('Phiên chọn nội dung đã hết hạn. Hãy bấm lại từ nền tảng.');
    const sess = JSON.parse(s);
    const pl = await this.prisma.ltiPlatform.findUnique({ where: { id: sess.platformId } });
    const courses = await this.prisma.course.findMany({ where: { id: { in: pl?.allowedCourseIds ?? [] }, status: 'PUBLISHED', publishedVersionId: { not: null } }, orderBy: { title: 'asc' }, select: { slug: true, title: true, summary: true } });
    const nonce = randomBytes(16).toString('base64');
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self' ${webOrigin()}; frame-ancestors *`);
    res.removeHeader('X-Frame-Options');
    res.type('html').send(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chọn khóa học</title>
<style nonce="${nonce}">body{font-family:system-ui,sans-serif;margin:0;padding:24px;color:#1f1f1f}h1{font-size:22px;margin:0 0 6px}p{color:#474c55;margin:0 0 18px}ul{list-style:none;padding:0;margin:0;display:grid;gap:10px}li{border:1px solid #e2e4e8;border-radius:8px;padding:14px;display:flex;gap:12px;align-items:center}li div{flex:1}b{display:block}small{color:#6b7079}button{font:inherit;padding:8px 16px;border-radius:6px;border:0;background:#0056d2;color:#fff;cursor:pointer}</style></head>
<body><h1>Chọn khóa học để gắn vào lớp</h1><p>Học viên bấm vào liên kết trên nền tảng sẽ vào học khóa này; điểm được gửi về sổ điểm của lớp.</p>${courses.length ? '' : '<p>Chưa có khóa nào được mở cho nền tảng này. Liên hệ quản trị hệ thống để được mở khóa.</p>'}<ul>
${courses.map((c) => `<li><div><b>${esc(c.title)}</b><small>${esc(c.summary)}</small></div><form method="post" action="/api/lti/deep-link/${esc(key)}"><input type="hidden" name="course" value="${esc(c.slug)}"><button type="submit" aria-label="Chọn ${esc(c.title)}">Chọn</button></form></li>`).join('\n')}
</ul></body></html>`);
  }

  @Public() @NoCsrf() @Post('lti/deep-link/:key')
  async dlPick(@Param('key') key: string, @Body() b: { course?: string }, @Res() res: Response) {
    const raw = await this.redis.getdel(`lms:lti:dl:${key}`);
    if (!raw) throw new NotFoundException('Phiên chọn nội dung đã hết hạn');
    const s = JSON.parse(raw);
    const c = await this.prisma.course.findUnique({ where: { slug: String(b?.course ?? '') } });
    if (!c?.publishedVersionId) throw new NotFoundException('Không có khóa học này');
    const pl = await this.prisma.ltiPlatform.findUnique({ where: { id: s.platformId } });
    if (!pl?.allowedCourseIds.includes(c.id)) throw new ForbiddenException('Khóa học này chưa được mở cho nền tảng của bạn');
    const k = await toolKey(this.prisma, 'lti');
    const jwt = await new SignJWT({
      nonce: randomBytes(16).toString('base64url'), [C.messageType]: 'LtiDeepLinkingResponse', [C.version]: '1.3.0', [C.deployment]: s.dep,
      ...(s.dl.data ? { [C.dlData]: s.dl.data } : {}),
      [C.dlItems]: [{ type: 'ltiResourceLink', title: c.title, text: c.summary, url: `${webOrigin()}/courses/${c.slug}`, custom: { course: c.slug }, lineItem: { scoreMaximum: 100, label: c.title, tag: 'lms-course-grade' } }],
    }).setProtectedHeader({ alg: 'RS256', kid: k.kid, typ: 'JWT' }).setIssuer(s.clientId).setAudience(s.iss).setIssuedAt().setExpirationTime('5m').sign(k.privateKey);
    const nonce = randomBytes(16).toString('base64');
    let ret: URL;
    try { ret = new URL(s.dl.deep_link_return_url); } catch { throw new BadRequestException('deep_link_return_url không hợp lệ'); }
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; form-action ${ret.origin}; frame-ancestors *`);
    res.removeHeader('X-Frame-Options');
    res.type('html').send(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Đang gửi lựa chọn</title></head><body>
<form id="f" method="post" action="${esc(ret.toString())}"><input type="hidden" name="JWT" value="${esc(jwt)}"><noscript><button type="submit">Gửi lựa chọn về nền tảng</button></noscript></form>
<p>Đang gửi lựa chọn về nền tảng…</p><script nonce="${nonce}">document.getElementById('f').submit();</script></body></html>`);
  }

  // ─── Quản trị ───
  @Roles('ADMIN') @Get('admin/lti')
  async info() {
    const [platforms, links] = await Promise.all([
      this.prisma.ltiPlatform.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.ltiLink.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
    ]);
    const courses = await this.prisma.course.findMany({ where: { id: { in: links.map((l) => l.courseId) } }, select: { id: true, title: true } });
    const counts = await this.prisma.ltiGrade.groupBy({ by: ['linkId'], where: { linkId: { in: links.map((l) => l.id) } }, _count: { _all: true } });
    const errs = await this.prisma.ltiGrade.groupBy({ by: ['linkId'], where: { linkId: { in: links.map((l) => l.id) }, error: { not: null } }, _count: { _all: true } });
    const w = webOrigin();
    const allCourses = await this.prisma.course.findMany({ where: { status: 'PUBLISHED' }, orderBy: { title: 'asc' }, select: { id: true, title: true, accessMode: true } });
    return {
      courses: allCourses,
      tool: { loginUrl: `${w}/api/lti/login`, launchUrl: `${w}/api/lti/launch`, deepLinkUrl: `${w}/api/lti/launch`, jwksUrl: `${w}/api/lti/jwks`, domain: new URL(w).host, targetExample: `${w}/courses/<mã khóa>` },
      platforms,
      links: links.map((l) => ({
        id: l.id, platform: platforms.find((p) => p.id === l.platformId)?.name, course: courses.find((c) => c.id === l.courseId)?.title, contextTitle: l.contextTitle, title: l.title,
        ags: l.agsScopes.includes(SCOPES.score), nrps: !!l.membershipsUrl, members: (counts as any[]).find((c) => c.linkId === l.id)?._count._all ?? 0,
        gradeErrors: (errs as any[]).find((c) => c.linkId === l.id)?._count._all ?? 0, lastSyncAt: l.lastSyncAt, createdAt: l.createdAt,
      })),
    };
  }

  @Roles('ADMIN') @Post('admin/lti/platforms')
  async addPlatform(@Body() dto: PlatformDto, @CurrentUser() u: AuthUser) {
    if (await this.prisma.ltiPlatform.findUnique({ where: { issuer_clientId: { issuer: dto.issuer, clientId: dto.clientId } } })) throw new BadRequestException('Nền tảng với issuer và client_id này đã có');
    for (const [k, v] of [['Địa chỉ đăng nhập', dto.authLoginUrl], ['Địa chỉ cấp token', dto.authTokenUrl], ['Địa chỉ JWKS', dto.jwksUrl]] as const) {
      try { await assertSafeUrl(v); } catch (e) { if (e instanceof OutboundError) throw new BadRequestException(`${k}: ${e.message}`); throw e; }
    }
    await this.assertCourses(dto.allowedCourseIds ?? []);
    const p = await this.prisma.ltiPlatform.create({ data: { id: newId(), ...dto, deploymentIds: dto.deploymentIds.map((d) => d.trim()).filter(Boolean) } });
    await this.audit.log(u, 'lti.platform.create', 'LtiPlatform', p.id, { name: dto.name, issuer: dto.issuer });
    return p;
  }

  @Roles('ADMIN') @Patch('admin/lti/platforms/:id')
  async setActive(@Param('id') id: string, @Body() dto: PlatformPatchDto, @CurrentUser() u: AuthUser) {
    if (dto.allowedCourseIds) await this.assertCourses(dto.allowedCourseIds);
    await this.prisma.ltiPlatform.update({ where: { id }, data: { ...(dto.active !== undefined ? { active: dto.active } : {}), ...(dto.allowedCourseIds ? { allowedCourseIds: [...new Set(dto.allowedCourseIds)] } : {}) } });
    if (dto.active !== undefined) await this.audit.log(u, dto.active ? 'lti.platform.enable' : 'lti.platform.disable', 'LtiPlatform', id, {});
    if (dto.allowedCourseIds) await this.audit.log(u, 'lti.platform.courses', 'LtiPlatform', id, { courses: dto.allowedCourseIds.length });
    return { ok: true };
  }

  private async assertCourses(ids: string[]) {
    if (!ids.length) return;
    const n = await this.prisma.course.count({ where: { id: { in: ids } } });
    if (n !== new Set(ids).size) throw new BadRequestException('Có khóa học không tồn tại trong danh sách');
  }

  /** Đồng bộ danh sách lớp (NRPS): ghi danh mọi học viên đang hoạt động của lớp vào khóa. */
  @Roles('ADMIN') @Post('admin/lti/links/:id/sync')
  async sync(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const link = await this.prisma.ltiLink.findUnique({ where: { id } });
    if (!link?.membershipsUrl) throw new BadRequestException('Liên kết này không có dịch vụ danh sách lớp');
    const p = await this.prisma.ltiPlatform.findUniqueOrThrow({ where: { id: link.platformId } });
    const course = await this.prisma.course.findUniqueOrThrow({ where: { id: link.courseId } });
    if (!p.allowedCourseIds.includes(course.id)) throw new BadRequestException('Khóa của liên kết này không còn được mở cho nền tảng');
    const hosts = platformHosts(p);
    const tok = await platformToken(this.prisma, p, [SCOPES.nrps]).catch((e) => { throw new BadRequestException(e.message); });
    let url: string | null = link.membershipsUrl, added = 0, seen = 0;
    for (let page = 0; url && page < 50; page++) {
      let r: globalThis.Response;
      try { r = await safeFetch(url, { headers: { authorization: `Bearer ${tok}`, accept: 'application/vnd.ims.lti-nrps.v2.membershipcontainer+json' } }, hosts); }
      catch (e) { if (e instanceof OutboundError) throw new BadRequestException(e.message); throw e; }
      if (!r.ok) throw new BadRequestException(`Nền tảng trả lỗi ${r.status} khi đọc danh sách lớp`);
      const j: any = await r.json();
      for (const m of j.members ?? []) {
        if ((m.status ?? 'Active') !== 'Active' || !m.user_id) continue;
        const rs: string[] = m.roles ?? [];
        if (!rs.some((x) => /#Learner$|^Learner$/.test(x))) continue;
        seen++;
        const userId = await this.ensureUser(p, String(m.user_id), m.name ?? [m.given_name, m.family_name].filter(Boolean).join(' '));
        const before = await this.prisma.ltiGrade.findUnique({ where: { linkId_userId: { linkId: link.id, userId } } });
        await this.enroll.grant({ userId, courseId: link.courseId, source: 'LTI', sourceRef: link.id, orgId: course.orgId });
        if (!before) { await this.prisma.ltiGrade.create({ data: { linkId: link.id, userId, sub: String(m.user_id) } }); added++; }
      }
      const next = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get('link') ?? '');
      url = next ? next[1] : null;
    }
    await this.prisma.ltiLink.update({ where: { id }, data: { lastSyncAt: new Date() } });
    // đồng bộ lại thì cho gửi điểm thử lại từ đầu
    await this.prisma.ltiGrade.updateMany({ where: { linkId: id }, data: { failures: 0, retryAt: null } });
    await this.audit.log(u, 'lti.roster.sync', 'LtiLink', id, { seen, added });
    return { seen, added };
  }
}
