import { toStatement } from '../../common/learning-record.js';
import { Controller, Delete, Get, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { PrismaService } from '../../common/prisma.service.js';

/** Tài khoản của tôi: thiết bị đăng nhập, quyền dữ liệu cá nhân (Luật Bảo vệ dữ liệu cá nhân 91/2025). */
@Controller('me')
export class MeController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @Get('sessions')
  async sessions(@CurrentUser() u: AuthUser, @Req() req: Request) {
    const ss = await this.prisma.session.findMany({ where: { userId: u.id }, orderBy: { lastSeenAt: 'desc' } });
    return ss.map((s) => ({ id: s.id, userAgent: s.userAgent, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, current: s.id === (req as any).sessionId }));
  }

  @Delete('sessions/:id')
  async revoke(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.session.deleteMany({ where: { id, userId: u.id } });
    if (!r.count) throw new NotFoundException();
    return { ok: true };
  }

  /** Tải toàn bộ dữ liệu cá nhân dạng JSON (quyền được truy cập dữ liệu). */
  @Get('export')
  async export(@CurrentUser() u: AuthUser, @Res() res: Response) {
    const [user, enrollments, orders, progress, notes, posts, certificates, attempts, learningRecords] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { email: true, fullName: true, role: true, createdAt: true } }),
      this.prisma.enrollment.findMany({ where: { userId: u.id }, include: { course: { select: { title: true } } } }),
      this.prisma.order.findMany({ where: { userId: u.id }, include: { items: true, payments: true, invoice: true } }),
      this.prisma.lessonProgress.findMany({ where: { userId: u.id }, omit: { watchedMap: true } }),
      this.prisma.lessonNote.findMany({ where: { userId: u.id } }),
      this.prisma.discussion.findMany({ where: { userId: u.id } }),
      this.prisma.certificate.findMany({ where: { userId: u.id } }),
      this.prisma.attempt.findMany({ where: { userId: u.id }, select: { lessonId: true, startedAt: true, submittedAt: true, scorePercent: true, passed: true } }),
      this.prisma.learningEvent.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'asc' } }),
    ]);
    await this.audit.log(u, 'privacy.export', 'User', u.id);
    res.attachment('du-lieu-cua-toi.json').type('application/json')
      .send(JSON.stringify({ exportedAt: new Date(), user, enrollments, orders, progress, notes, posts, certificates, attempts, learningRecords: learningRecords.map((e) => toStatement(e, user.fullName)) }, null, 2));
  }

  /** Yêu cầu xóa tài khoản: quản trị xử lý, ẩn danh hóa; hóa đơn, đơn hàng giữ theo quy định kế toán. */
  @Post('delete-request')
  async requestDelete(@CurrentUser() u: AuthUser) {
    const open = await this.prisma.dataRequest.findFirst({ where: { userId: u.id, kind: 'DELETE', status: 'OPEN' } });
    if (open) return { ok: true, id: open.id, already: true };
    const r = await this.prisma.dataRequest.create({ data: { id: newId(), userId: u.id, email: u.email, kind: 'DELETE' } });
    await this.audit.log(u, 'privacy.delete_request', 'User', u.id);
    return { ok: true, id: r.id };
  }

  @Get('delete-request')
  async deleteStatus(@CurrentUser() u: AuthUser) {
    return this.prisma.dataRequest.findFirst({ where: { userId: u.id, kind: 'DELETE' }, orderBy: { createdAt: 'desc' } });
  }
}
