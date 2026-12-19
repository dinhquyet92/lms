import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, Public, SESSION_COOKIE, type AuthUser } from '../../common/auth.js';
import { IdentityService } from './identity.service.js';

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

@Controller('auth')
export class IdentityController {
  constructor(private svc: IdentityService) {}

  private async startSession(userId: string, req: Request, res: Response) {
    const { token, maxAgeMs } = await this.svc.createSession(userId, req.headers['user-agent']);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: maxAgeMs, path: '/',
    });
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.svc.register(dto.email, dto.fullName, dto.password);
    await this.startSession(u.id, req, res);
    return { ok: true };
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.svc.login(dto.email, dto.password);
    await this.startSession(u.id, req, res);
    return { ok: true, role: u.role };
  }

  @Public()
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const t = req.cookies?.[SESSION_COOKIE];
    if (t) await this.svc.destroySession(t);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Public()
  @Get('me')
  me(@CurrentUser() user?: AuthUser) {
    return { user: user ?? null };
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
    await this.startSession(u.id, req, res);
    return { ok: true };
  }
}
