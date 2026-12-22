import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, Public, Roles, SESSION_COOKIE, isStaffRole, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { IdentityService } from './identity.service.js';
import { SsoService, type SsoSessionInfo } from './sso.service.js';

class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ' }) email: string;
  @IsString() @MinLength(2) @MaxLength(100) fullName: string;
  @IsString() @MinLength(8, { message: 'Mật khẩu cần ít nhất 8 ký tự' }) @MaxLength(128) password: string;
}
class LoginDto {
  @IsEmail({}, { message: 'Email không hợp lệ' }) email: string;
  @IsString() @MaxLength(128) password: string;
}
class SetupDto {
  @IsString() @MinLength(8, { message: 'Mật khẩu cần ít nhất 8 ký tự' }) @MaxLength(128) password: string;
}
class ForgotDto {
  @IsEmail({}, { message: 'Email không hợp lệ' }) email: string;
}
class ChangePasswordDto {
  @IsString() @MaxLength(128) current: string;
  @IsString() @MinLength(8, { message: 'Mật khẩu mới cần ít nhất 8 ký tự' }) @MaxLength(128) password: string;
}
class TotpLoginDto {
  @IsString() @MaxLength(100) ticket: string;
  @IsString() @MaxLength(10) code: string;
}
class TotpCodeDto {
  @IsString() @MaxLength(10) code: string;
}

@Controller('auth')
export class IdentityController {
  constructor(private svc: IdentityService, private audit: AuditService, private sso: SsoService) {}

  private async startSession(u: { id: string; role: AuthUser['role'] }, req: Request, res: Response, mfa = false, sso?: SsoSessionInfo | null) {
    const { token, maxAgeMs } = await this.svc.createSession(u.id, req.headers['user-agent'], { staff: isStaffRole(u.role), mfa, sso });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: maxAgeMs, path: '/',
    });
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.svc.register(dto.email, dto.fullName, dto.password);
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.svc.login(dto.email, dto.password, req.ip ?? '');
    // Đã bật xác thực hai lớp: chưa tạo phiên, trả vé để nhập mã ở bước 2
    if (u.totpEnabledAt) return { ok: true, mfa: 'totp', ticket: await this.svc.issueMfaTicket(u.id) };
    await this.startSession(u, req, res);
    return { ok: true, role: u.role };
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login/totp')
  async loginTotp(@Body() dto: TotpLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.svc.completeMfaLogin(dto.ticket, dto.code);
    await this.startSession(u, req, res, true, await this.svc.takeMfaTicketSso(dto.ticket));
    return { ok: true, role: u.role };
  }

  /** Quên mật khẩu: luôn trả ok để không lộ email nào có tài khoản. */
  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password/forgot')
  forgot(@Body() dto: ForgotDto) {
    return this.svc.forgotPassword(dto.email);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('password/change')
  changePassword(@Body() dto: ChangePasswordDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.svc.changePassword(u, (req as any).sessionId, dto.current, dto.password);
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email/:token')
  async verifyEmail(@Param('token') token: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.svc.verifyEmail(token);
    // Mở liên kết trong email là đăng nhập luôn; tài khoản đã bật xác thực hai lớp thì vẫn phải đăng nhập đủ hai bước
    const signedIn = !u.totpEnabledAt;
    if (signedIn) await this.startSession(u, req, res);
    return { ok: true, email: u.email, signedIn };
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('verify-email-resend')
  resendVerification(@CurrentUser() u: AuthUser) {
    return this.svc.resendVerification(u.id);
  }

  /** Tạo khóa TOTP mới (mã QR) để bật xác thực hai lớp. */
  @Post('totp/setup')
  totpSetup(@CurrentUser() u: AuthUser) {
    return this.svc.totpSetup(u);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('totp/enable')
  totpEnable(@Body() dto: TotpCodeDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.svc.totpEnable(u, (req as any).sessionId, dto.code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('totp/verify')
  totpVerify(@Body() dto: TotpCodeDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.svc.totpVerifySession(u, (req as any).sessionId, dto.code);
  }

  /**
   * Đăng xuất. Phiên mở bằng SSO: trả thêm ssoLogoutUrl để trình duyệt sang IdP đăng xuất luôn phiên bên đó
   * (các ứng dụng khác dùng chung WSO2 cũng được báo đăng xuất). app=admin khi gọi từ trang quản trị.
   */
  @Public()
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: { app?: string } = {}, @CurrentUser() user?: AuthUser) {
    const t = req.cookies?.[SESSION_COOKIE];
    if (t && user) await this.audit.log(user, 'auth.logout', 'User', user.id);
    const s = t ? await this.svc.destroySession(t) : null;
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    const ssoLogoutUrl = await this.sso.logoutUrl(s, body?.app === 'admin' ? 'admin' : 'web').catch(() => null);
    return ssoLogoutUrl ? { ok: true, ssoLogoutUrl } : { ok: true };
  }

  @Public()
  @Get('me')
  async me(@Req() req: Request, @CurrentUser() user?: AuthUser) {
    return { user: user ?? null, mfa: await this.svc.mfaStatus(user, (req as any).sessionMfaAt) };
  }

  @Public()
  @Get('setup/:token')
  setupInfo(@Param('token') token: string) {
    return this.svc.setupInfo(token);
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('setup/:token')
  async setup(@Param('token') token: string, @Body() dto: SetupDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.svc.setupPassword(token, dto.password);
    // Nhân viên đã bật TOTP vẫn phải qua bước nhập mã
    if (u.totpEnabledAt) return { ok: true, mfa: 'totp', ticket: await this.svc.issueMfaTicket(u.id) };
    await this.startSession(u, req, res);
    return { ok: true };
  }
}
