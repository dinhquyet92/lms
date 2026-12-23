import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { AuditService } from '../../common/audit.service.js';
import { newId, randomToken, sha256 } from '../../common/ids.js';
import {
  amrIsMfa, codeFromClaims, roleFromGroups, oidcConfig, oidcMetadata, pkceChallenge, safeRelative, verifyIdToken, verifyLogoutToken,
  type OidcConfig,
} from './oidc.js';

export type SsoApp = 'web' | 'admin';
export const webOrigin = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/+$/, '');
export const adminOrigin = () => (process.env.ADMIN_ORIGIN ?? 'http://localhost:3001').replace(/\/+$/, '');
export const appOrigin = (app: SsoApp) => (app === 'admin' ? adminOrigin() : webOrigin());
/** Trình duyệt gọi API qua /api của chính trang (Next chuyển tiếp, Nginx bỏ tiền tố). */
export const redirectUri = (app: SsoApp) => `${appOrigin(app)}/api/auth/sso/callback`;
/** Nơi IdP đưa trình duyệt về sau khi đăng xuất chung. Phải khai trong Callback URL của ứng dụng bên WSO2. */
export const postLogoutUri = (app: SsoApp) => (app === 'admin' ? `${adminOrigin()}/login` : `${webOrigin()}/`);

const STATE_TTL_S = 600;
const stateKey = (state: string) => `lms:oidc:state:${sha256(state)}`;

/** Lỗi đăng nhập SSO: mã ngắn đưa về trang đăng nhập (?sso_error=...), trang hiện câu tiếng Việt. */
export class SsoError extends Error {
  constructor(public code: 'state' | 'denied' | 'idp' | 'no_email' | 'no_account' | 'conflict' | 'disabled' | 'learner', detail?: string) {
    super(detail ?? code);
  }
}

export interface SsoSessionInfo { sid: string | null; sub: string; idToken: string }
export interface SsoResult {
  app: SsoApp;
  next: string | null;
  user: { id: string; email: string; fullName: string; role: any; orgId: string | null; totpEnabledAt: Date | null };
  idpMfa: boolean;
  sso: SsoSessionInfo;
}

@Injectable()
export class SsoService {
  private log = new Logger('SSO');
  constructor(private prisma: PrismaService, private redis: RedisService, private audit: AuditService) {}

  config(): OidcConfig | null {
    const c = oidcConfig();
    return c && c.clientId && c.clientSecret ? c : null;
  }

  /** Bước 1: tạo state, nonce, PKCE, giữ 10 phút trong Valkey; trả địa chỉ trang đăng nhập của IdP. */
  async start(app: SsoApp, next: unknown) {
    const c = this.config()!;
    const m = await oidcMetadata(c);
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken(48);
    await this.redis.set(stateKey(state), JSON.stringify({ app, next: safeRelative(next), nonce, verifier }), 'EX', STATE_TTL_S);
    const u = new URL(m.authorization_endpoint);
    u.search = new URLSearchParams({
      response_type: 'code', client_id: c.clientId, redirect_uri: redirectUri(app), scope: c.scopes,
      state, nonce, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256',
    }).toString();
    return { url: u.toString(), state };
  }

  /** Đọc state đã lưu (dùng một lần). Không có hoặc đã dùng thì null. */
  async takeState(state: string): Promise<{ app: SsoApp; next: string | null; nonce: string; verifier: string } | null> {
    if (!state) return null;
    const raw = await this.redis.getdel(stateKey(state));
    return raw ? JSON.parse(raw) : null;
  }

  /** Bước 2: đổi mã lấy token, kiểm tra id_token, tìm hoặc tạo tài khoản LMS. */
  async finish(st: { app: SsoApp; next: string | null; nonce: string; verifier: string }, code: string): Promise<SsoResult> {
    const c = this.config()!;
    const m = await oidcMetadata(c);
    const r = await fetch(m.token_endpoint, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: {
        'content-type': 'application/x-www-form-urlencoded', accept: 'application/json',
        // client_secret_basic: id và khóa mã hóa theo application/x-www-form-urlencoded trước khi ghép (RFC 6749 mục 2.3.1)
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(st.app), code_verifier: st.verifier }),
    });
    const tok = (await r.json().catch(() => ({}))) as { id_token?: string; access_token?: string; error?: string; error_description?: string };
    if (!r.ok || !tok.id_token) throw new SsoError('idp', `Đổi mã lấy token không được: ${tok.error ?? r.status} ${tok.error_description ?? ''}`);
    const claims = await verifyIdToken(c, m, tok.id_token, st.nonce).catch((e) => { throw new SsoError('idp', `id_token không hợp lệ: ${e.message}`); });
    // OIDC_DEBUG=on: ghi tên claim nhận được (không ghi giá trị), để dò cấu hình thuộc tính người dùng bên WSO2
    if (process.env.OIDC_DEBUG === 'on') this.log.log(`Claim trong id_token: ${Object.keys(claims).join(', ')}`);
    let info: Record<string, any> = { ...claims };
    // WSO2 thường chỉ trả email, họ tên qua userinfo (tùy cấu hình claim của ứng dụng)
    if (m.userinfo_endpoint && tok.access_token && (!info.email || !info.name || info.email_verified === undefined)) {
      const ui = await fetch(m.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
        .then((x) => (x.ok ? x.json() : null)).catch(() => null) as Record<string, any> | null;
      if (process.env.OIDC_DEBUG === 'on') this.log.log(`Claim trong userinfo: ${ui ? Object.keys(ui).join(', ') : '(không đọc được)'}`);
      // userinfo phải cùng sub với id_token (OIDC Core 5.3.2)
      if (ui && ui.sub === claims.sub) info = { ...ui, ...claims };
      if (ui && ui.sub === claims.sub) for (const k of ['email', 'email_verified', 'name', 'given_name', 'family_name', 'preferred_username']) if (info[k] === undefined && ui[k] !== undefined) info[k] = ui[k];
    }
    let user = await this.resolveUser(c, String(claims.sub), info).catch((e) => {
      // Ghi tên các claim nhận được (không ghi giá trị) để quản trị biết cần bật thêm thuộc tính nào bên WSO2
      if (e instanceof SsoError && e.code === 'no_email') this.log.warn(`Không dùng được email từ IdP (${e.message}). Claim nhận được: ${Object.keys(info).join(', ')}; email_verified=${JSON.stringify(info.email_verified)}`);
      throw e;
    });
    // Nhóm bên IdP -> vai trò nhân viên: chỉ nâng học viên lên, không hạ ai, không bao giờ cấp ADMIN (vai trò quản trị vẫn cấp trong LMS)
    const mapped = roleFromGroups(c, info);
    if (mapped && user.role === 'LEARNER') {
      user = await this.prisma.user.update({ where: { id: user.id }, data: { role: mapped } });
      await this.audit.log(this.actor(user), 'auth.sso_role_grant', 'User', user.id, { role: mapped });
    }
    if (st.app === 'admin' && user.role === 'LEARNER') throw new SsoError('learner');
    return {
      app: st.app, next: st.next, user, idpMfa: amrIsMfa(c, claims.amr),
      sso: { sid: typeof claims.sid === 'string' ? claims.sid : null, sub: String(claims.sub), idToken: tok.id_token },
    };
  }

  /**
   * Tìm tài khoản: (1) đã gắn theo issuer + sub; (2) chưa gắn nhưng IdP xác nhận email: gắn vào tài khoản LMS có email đó;
   * (3) chưa có tài khoản: tự tạo tài khoản học viên (OIDC_JIT=on). Vai trò nhân viên vẫn do quản trị LMS cấp.
   */
  private async resolveUser(c: OidcConfig, sub: string, info: Record<string, any>) {
    const issuer = c.issuer;
    const email = typeof info.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(info.email.trim()) ? info.email.trim().toLowerCase() : null;
    const emailOk = !!email && (info.email_verified === true || info.email_verified === 'true' || c.trustEmail);
    // Tên người Việt: họ trước tên (Nguyễn Văn An). OIDC_NAME_ORDER=given-first cho tên kiểu phương Tây.
    const parts = process.env.OIDC_NAME_ORDER === 'given-first' ? [info.given_name, info.family_name] : [info.family_name, info.given_name];
    const fullName = String(info.name || parts.filter(Boolean).join(' ') || info.preferred_username || email?.split('@')[0] || 'Người học').trim().slice(0, 100);

    const code = codeFromClaims(c, info);
    const linked = await this.prisma.externalIdentity.findUnique({ where: { issuer_subject: { issuer, subject: sub } }, include: { user: true } });
    if (linked) {
      if (linked.user.deletedAt) throw new SsoError('disabled');
      await this.prisma.externalIdentity.update({ where: { id: linked.id }, data: { lastLoginAt: new Date(), email } });
      // Bổ sung mã sinh viên cho tài khoản đã gắn từ trước, nếu chưa có và mã chưa thuộc người khác
      if (code && !linked.user.studentCode && !(await this.prisma.user.findFirst({ where: { studentCode: code }, select: { id: true } }))) {
        return this.prisma.user.update({ where: { id: linked.user.id }, data: { studentCode: code } });
      }
      return linked.user;
    }
    // Mã do nhà trường cấp và người dùng không tự sửa được: tin hơn email. Chỉ gắn khi tài khoản chưa gắn người khác ở IdP này.
    if (code) {
      const byCode = await this.prisma.user.findFirst({ where: { studentCode: code, deletedAt: null } });
      if (byCode) {
        if (await this.prisma.externalIdentity.findFirst({ where: { userId: byCode.id, issuer } })) throw new SsoError('conflict');
        await this.prisma.externalIdentity.create({ data: { id: newId(), provider: 'oidc', issuer, subject: sub, userId: byCode.id, email } });
        await this.audit.log(this.actor(byCode), 'auth.sso_link', 'User', byCode.id, { issuer, by: 'student_code' });
        return byCode;
      }
    }
    if (!email) throw new SsoError('no_email', 'IdP không gửi claim email');
    const existing = await this.prisma.user.findFirst({ where: { email, deletedAt: null } });
    if (existing) {
      // Chỉ gắn khi IdP xác nhận email là của người này
      if (!emailOk) throw new SsoError('no_email', 'IdP không xác nhận email (email_verified)');
      // Tài khoản này đã gắn một người khác ở cùng IdP (email bên IdP được đổi sang người khác): không tự gắn
      const other = await this.prisma.externalIdentity.findFirst({ where: { userId: existing.id, issuer } });
      if (other) throw new SsoError('conflict');
      // Tài khoản đã có mã sinh viên khác với mã IdP gửi: không phải cùng một người
      if (code && existing.studentCode && existing.studentCode !== code) throw new SsoError('conflict');
      const setCode = code && !existing.studentCode && !(await this.prisma.user.findFirst({ where: { studentCode: code }, select: { id: true } })) ? code : null;
      const user = await this.prisma.$transaction(async (tx) => {
        await tx.externalIdentity.create({ data: { id: newId(), provider: 'oidc', issuer, subject: sub, userId: existing.id, email } });
        if (setCode) await tx.user.update({ where: { id: existing.id }, data: { studentCode: setCode } });
        if (existing.emailVerifiedAt) return existing;
        // Tài khoản tự đăng ký mà chưa xác minh email: có thể do người khác tạo trước bằng email này. Bỏ mật khẩu đó, đăng xuất mọi nơi.
        await tx.session.deleteMany({ where: { userId: existing.id } });
        return tx.user.update({ where: { id: existing.id }, data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, passwordHash: null } });
      });
      await this.audit.log(this.actor(user), 'auth.sso_link', 'User', user.id, { issuer, unverifiedBefore: !existing.emailVerifiedAt });
      return user;
    }
    if (!c.jit) throw new SsoError('no_account');
    if (!emailOk) throw new SsoError('no_email', 'IdP không xác nhận email (email_verified)');
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { id: newId(), email, fullName, emailVerifiedAt: new Date(), studentCode: code && !(await tx.user.findFirst({ where: { studentCode: code }, select: { id: true } })) ? code : null } });
      await tx.externalIdentity.create({ data: { id: newId(), provider: 'oidc', issuer, subject: sub, userId: u.id, email } });
      return u;
    });
    await this.audit.log(this.actor(user), 'auth.sso_signup', 'User', user.id, { issuer });
    return user;
  }

  private actor(u: { id: string; email: string; fullName: string; role: any; orgId: string | null }) {
    return { id: u.id, email: u.email, fullName: u.fullName, role: u.role, orgId: u.orgId };
  }

  /** Địa chỉ đăng xuất bên IdP (RP-Initiated Logout 1.0) cho phiên mở bằng SSO; null nếu không cần. */
  async logoutUrl(session: { ssoSub: string | null; ssoIdToken: string | null } | null, app: SsoApp): Promise<string | null> {
    const c = this.config();
    if (!c || !c.singleLogout || !session?.ssoSub) return null;
    const m = await oidcMetadata(c).catch(() => null);
    if (!m?.end_session_endpoint) return null;
    const u = new URL(m.end_session_endpoint);
    const q = new URLSearchParams({ client_id: c.clientId, post_logout_redirect_uri: postLogoutUri(app), state: randomToken(16) });
    if (session.ssoIdToken) q.set('id_token_hint', session.ssoIdToken);
    u.search = q.toString();
    return u.toString();
  }

  /** IdP báo phiên bên đó đã kết thúc (Back-Channel Logout 1.0): xóa phiên LMS tương ứng. Trả số phiên đã xóa. */
  async backchannelLogout(token: string) {
    const c = this.config();
    if (!c) throw new Error('SSO chưa bật');
    const m = await oidcMetadata(c);
    const p = await verifyLogoutToken(c, m, token);
    // Mỗi logout_token chỉ dùng một lần
    if (!(await this.redis.set(`lms:oidc:bcl:${sha256(String(p.jti))}`, '1', 'EX', 1200, 'NX'))) throw new Error('logout_token đã dùng');
    // Có sid: đăng xuất đúng phiên đó (và phiên SSO của cùng người mà id_token lúc đăng nhập không có sid). Chỉ có sub: mọi phiên SSO của người đó.
    const where = p.sid
      ? { OR: [{ ssoSid: p.sid }, ...(p.sub ? [{ ssoSub: p.sub, ssoSid: null }] : [])] }
      : { ssoSub: p.sub! };
    const sessions = await this.prisma.session.findMany({ where, select: { id: true, userId: true } });
    const r = await this.prisma.session.deleteMany({ where: { id: { in: sessions.map((s) => s.id) } } });
    for (const uid of new Set(sessions.map((s) => s.userId))) await this.audit.log(null, 'auth.sso_backchannel_logout', 'User', uid, { sid: p.sid ?? null });
    this.log.log(`Đăng xuất qua kênh sau: ${r.count} phiên`);
    return r.count;
  }
}
