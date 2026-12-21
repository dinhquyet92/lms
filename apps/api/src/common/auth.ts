import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
  UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Role } from '../generated/prisma/enums.js';
import { PrismaService } from './prisma.service.js';
import { sha256 } from './ids.js';

export const SESSION_COOKIE = 'lms_sid';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  orgId: string | null;
}

declare module 'express' {
  interface Request {
    user?: AuthUser;
  }
}

const ROLES_KEY = 'roles';
const PUBLIC_KEY = 'public';
/** Chỉ các vai trò này được gọi. ADMIN luôn được phép; @Roles() không đối số = chỉ ADMIN. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
/** Không cần đăng nhập (vẫn đọc phiên nếu có). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Bỏ kiểm tra CSRF cho yêu cầu không dùng cookie đăng nhập (xác thực bằng vé trong đường dẫn, JWT, khóa API). */
export const NO_CSRF_KEY = 'noCsrf';
export const NoCsrf = () => SetMetadata(NO_CSRF_KEY, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<Request>().user;
});

/**
 * Phiên lưu ở máy chủ (stateful): cookie chỉ chứa token ngẫu nhiên,
 * DB lưu bản băm. Thu hồi phiên = xóa dòng.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private prisma: PrismaService, private reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);

    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (token) {
      const s = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
      if (s && s.expiresAt > new Date() && !s.user.deletedAt) {
        const u = s.user;
        // cập nhật "lần cuối dùng" tối đa mỗi 5 phút để không ghi DB mỗi yêu cầu
        if (Date.now() - s.lastSeenAt.getTime() > 300_000) void this.prisma.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
        (req as any).sessionId = s.id;
        req.user = { id: u.id, email: u.email, fullName: u.fullName, role: u.role, orgId: u.orgId };
      }
    }
    if (isPublic) return true;
    if (!req.user) throw new UnauthorizedException('Bạn cần đăng nhập');
    if (roles !== undefined && req.user.role !== 'ADMIN' && !roles.includes(req.user.role)) {
      throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này');
    }
    return true;
  }
}

/**
 * Chống CSRF: mọi yêu cầu thay đổi dữ liệu phải có header tùy biến,
 * trình duyệt không tự gửi header này từ trang khác. Cookie còn SameSite=Lax.
 * Callback IPN của VNPay được miễn vì là GET từ máy chủ VNPay.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_CSRF_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    if (req.headers['x-lms-csrf'] !== '1') throw new ForbiddenException('Thiếu header chống CSRF');
    return true;
  }
}
