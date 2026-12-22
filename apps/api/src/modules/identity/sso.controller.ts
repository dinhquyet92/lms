import { Body, Controller, Get, HttpCode, Logger, NotFoundException, Post, Query, Req, Res } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { isStaffRole, NoCsrf, Public, SESSION_COOKIE } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { IdentityService } from './identity.service.js';
import { appOrigin, SsoError, SsoService, type SsoApp } from './sso.service.js';

/** Cookie gắn state với trình duyệt đã bấm nút (chống ép đăng nhập vào tài khoản người khác, login CSRF). */
const STATE_COOKIE = 'lms_oidc_state';

/**
 * Đăng nhập một lần qua OpenID Connect (WSO2 Identity Server). Trình duyệt đi:
 * trang LMS → /api/auth/sso/start → trang đăng nhập WSO2 → /api/auth/sso/callback → trang LMS (đã đăng nhập).
 */
@Controller('auth/sso')
export class SsoController {
  private log = new Logger('SSO');
  constructor(private sso: SsoService, private ids: IdentityService, private audit: AuditService) {}

  /** Trang đăng nhập hỏi có hiện nút SSO không. */
  @Public() @SkipThrottle()
  @Get()
  info() {
    const c = this.sso.config();
    return c ? { enabled: true, label: c.label } : { enabled: false };
  }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('start')
  async start(@Query('app') appQ: string, @Query('next') next: string, @Req() req: Request, @Res() res: Response) {
    if (!this.sso.config()) throw new NotFoundException('Chưa bật đăng nhập một lần');
    const app: SsoApp = appQ === 'admin' ? 'admin' : 'web';
    // Đăng nhập quản trị chỉ qua tên miền quản trị (sau VPN)
    if (app === 'admin' && req.headers['x-lms-edge'] === 'public') throw new NotFoundException('Không tìm thấy');
    try {
      const { url, state } = await this.sso.start(app, next);
      res.cookie(STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 600_000, path: '/' });
      res.redirect(302, url);
    } catch (e: any) {
      this.log.error(`Không mở được trang đăng nhập IdP: ${e.message}`);
      res.redirect(302, `${appOrigin(app)}/login?sso_error=idp`);
    }
  }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('callback')
  async callback(@Query() q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    if (!this.sso.config()) throw new NotFoundException('Chưa bật đăng nhập một lần');
    const cookieState = req.cookies?.[STATE_COOKIE];
    res.clearCookie(STATE_COOKIE, { path: '/' });
    const state = typeof q.state === 'string' ? q.state : '';
    const st = state && cookieState === state ? await this.sso.takeState(state) : null;
    // Không biết đi về trang nào khi state sai: về trang học viên (trang quản trị nằm sau VPN, cũng mở được từ đó)
    const fail = (app: SsoApp, code: string, next?: string | null) => {
      const n = next ? `&next=${encodeURIComponent(next)}` : '';
      res.redirect(302, `${appOrigin(app)}/login?sso_error=${code}${n}`);
    };
    if (!st) return fail(req.headers['x-lms-edge'] === 'backoffice' ? 'admin' : 'web', 'state');
    if (st.app === 'admin' && req.headers['x-lms-edge'] === 'public') return fail('admin', 'state');
    if (q.error || typeof q.code !== 'string') return fail(st.app, q.error === 'access_denied' || q.error === 'login_required' ? 'denied' : 'idp', st.next);
    try {
      const r = await this.sso.finish(st, q.code);
      const origin = appOrigin(r.app);
      const next = r.next ?? (r.app === 'admin' ? (r.user.role === 'ORG_MANAGER' ? '/projects' : '/') : '/my-learning');
      await this.audit.log({ id: r.user.id, email: r.user.email, fullName: r.user.fullName, role: r.user.role, orgId: r.user.orgId }, 'auth.sso_login', 'User', r.user.id, { ip: req.ip, app: r.app, idpMfa: r.idpMfa });
      // Đã bật TOTP trên LMS mà IdP không báo đã qua xác thực hai lớp: vẫn nhập mã TOTP như đăng nhập bằng mật khẩu.
      // Vé đặt sau dấu # để không vào nhật ký máy chủ hay Referer.
      if (r.user.totpEnabledAt && !r.idpMfa) {
        const ticket = await this.ids.issueMfaTicket(r.user.id, r.sso);
        return res.redirect(302, `${origin}/login?next=${encodeURIComponent(next)}#mfa=${ticket}`);
      }
      const { token, maxAgeMs } = await this.ids.createSession(r.user.id, req.headers['user-agent'], { staff: isStaffRole(r.user.role), mfa: r.idpMfa, sso: r.sso });
      res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: maxAgeMs, path: '/' });
      res.redirect(302, `${origin}${next}`);
    } catch (e: any) {
      if (e instanceof SsoError) {
        if (e.code === 'idp') this.log.warn(e.message);
        return fail(st.app, e.code, st.next);
      }
      this.log.error(`Đăng nhập SSO lỗi: ${e.message}`);
      return fail(st.app, 'idp', st.next);
    }
  }

  /** WSO2 gọi khi phiên bên đó kết thúc (đăng xuất ở ứng dụng khác, quản trị WSO2 thu hồi phiên). */
  @Public() @NoCsrf() @HttpCode(200) @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('backchannel-logout')
  async backchannel(@Body() body: { logout_token?: string }, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    if (!this.sso.config()) throw new NotFoundException('Chưa bật đăng nhập một lần');
    try {
      const n = await this.sso.backchannelLogout(String(body?.logout_token ?? ''));
      return { ok: true, sessions: n };
    } catch (e: any) {
      this.log.warn(`logout_token bị từ chối: ${e.message}`);
      res.status(400);
      return { error: 'invalid_request' };
    }
  }
}
