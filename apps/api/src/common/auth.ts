import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
  UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import type { Role } from '../generated/prisma/enums.js';
import { PrismaService } from './prisma.service.js';
import { sha256 } from './ids.js';
import { staffMfaMode } from './config.js';

/**
 * Tên cookie phiên. Khi chạy thật dùng tiền tố __Host- : trình duyệt chỉ nhận cookie này khi có Secure, Path=/
 * và không có Domain, nên trang ở tên miền con khác (ví dụ miền nội dung gói) không ghi đè được phiên của trang học.
 */
export const SESSION_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-lms_sid' : 'lms_sid';

/** Phiên của nhân viên ngắn hơn phiên học viên. */
export const STAFF_SESSION_HOURS = 12;
export const isStaffRole = (r: Role) => r !== 'LEARNER';
/** Đường dẫn back-office: mọi API quản trị, soạn khóa, chấm bài, bán hàng đều nằm dưới /admin. */
export const isBackofficePath = (p: string) => p === '/admin' || p.startsWith('/admin/');
/** Đường dẫn chạy nội dung bên thứ ba: gói SCORM, cmi5 và kho xAPI. */
export const isContentPath = (p: string) => p === '/pkg' || p.startsWith('/pkg/') || p === '/xapi' || p.startsWith('/xapi/');

/**
 * Nginx ghi header X-LMS-Edge theo tên miền khách gọi vào (ghi đè giá trị khách gửi):
 * public (trang học viên), backoffice (quản trị, sau VPN), content (miền nội dung gói).
 * API chỉ phục vụ /admin qua backoffice và /pkg, /xapi qua content, kể cả khi Nginx lỡ cấu hình chuyển tiếp nhầm.
 * Yêu cầu không có header là gọi nội bộ (máy chủ Next gọi thẳng API trong mạng Docker).
 */
export type Edge = 'public' | 'backoffice' | 'content';
export function edgeAllows(edge: string | undefined, path: string): boolean {
  if (edge === undefined) return true;
  // Số đo và kiểm tra chi tiết chỉ cho mạng nội bộ (Prometheus, Docker), không qua tên miền nào
  if (path === '/metrics' || path.startsWith('/health/')) return false;
  const docs = path === '/docs' || path.startsWith('/docs/') || path.startsWith('/docs-json');
  if (edge === 'public') return !isBackofficePath(path) && !isContentPath(path) && !docs;
  if (edge === 'backoffice') return !isContentPath(path);
  if (edge === 'content') return isContentPath(path);
  return false;
}
export function edgeFilter(req: Request, res: Response, next: NextFunction) {
  const edge = req.headers['x-lms-edge'];
  if (!edgeAllows(Array.isArray(edge) ? edge[0] : edge, req.path)) {
    res.status(404).json({ statusCode: 404, message: 'Không tìm thấy' });
    return;
  }
  next();
}

/** Nhân viên vào back-office phải qua bước TOTP khi chế độ bắt buộc, hoặc khi chính họ đã bật TOTP. */
export function mfaBlocks(role: Role, path: string, totpEnabled: boolean, sessionMfaAt: Date | null, mode = staffMfaMode()) {
  if (!isStaffRole(role) || !isBackofficePath(path)) return false;
  if (sessionMfaAt) return false;
  return mode === 'required' || totpEnabled;
}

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
        (req as any).sessionMfaAt = s.mfaAt;
        req.user = { id: u.id, email: u.email, fullName: u.fullName, role: u.role, orgId: u.orgId };
        if (mfaBlocks(u.role, req.path, !!u.totpEnabledAt, s.mfaAt)) {
          throw new ForbiddenException({ statusCode: 403, code: 'MFA_REQUIRED', message: 'Cần xác thực hai lớp trước khi vào trang quản trị' });
        }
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
