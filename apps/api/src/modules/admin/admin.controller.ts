import { courseForEdit, ownedCourses } from '../../common/ownership.js';
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { rotateKey } from '../../common/tool-key.js';
import { paging } from '../commerce/commerce.controller.js';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { PrismaService } from '../../common/prisma.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { anonymizeUser } from '../identity/privacy.js';
import { RedisService, WORKER_BEAT_KEY } from '../../common/redis.service.js';
import { storage } from '../../adapters/storage.js';

class RoleDto {
  @IsIn(['LEARNER', 'INSTRUCTOR', 'ADMIN', 'ACCOUNTANT', 'ORG_MANAGER']) role: 'LEARNER' | 'INSTRUCTOR' | 'ADMIN' | 'ACCOUNTANT' | 'ORG_MANAGER';
}
class ExtraTimeDto {
  @IsIn([0, 25, 50, 100, 200]) percent: number;
}
class ReplyDto {
  @IsString() @MinLength(2) @MaxLength(4000) body: string;
}

const vnDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

@Controller('admin')
export class AdminController {
  constructor(private prisma: PrismaService, private audit: AuditService, private identity: IdentityService, private redis: RedisService) {}

  @Roles('ACCOUNTANT', 'INSTRUCTOR') @Get('dashboard')
  async dashboard(@CurrentUser() u: AuthUser) {
    // Việc cần chấm trong các khóa mình phụ trách (quản trị: mọi khóa)
    const mine = (await this.prisma.course.findMany({ where: ownedCourses(u), select: { id: true } })).map((c) => c.id);
    const toGrade = u.role === 'ACCOUNTANT' ? 0 : (await Promise.all([
      this.prisma.attempt.count({ where: { courseId: { in: mine }, needsReview: true } }),
      this.prisma.submission.count({ where: { courseId: { in: mine }, status: 'SUBMITTED' } }),
      this.prisma.gradeAppeal.count({ where: { courseId: { in: mine }, status: 'OPEN' } }),
    ])).reduce((a, b) => a + b, 0);
    const since = new Date(Date.now() - 29 * 86400_000);
    const [learners, paid, pendingTransfers, projects, enrollments, revenue, recentPaid, unanswered, mediaProcessing, openRequests, lastRecon, topCourses] = await Promise.all([
      this.prisma.user.count({ where: { role: 'LEARNER', deletedAt: null } }),
      this.prisma.order.count({ where: { status: 'PAID' } }),
      this.prisma.order.count({ where: { status: 'PENDING', method: 'BANK_TRANSFER' } }),
      this.prisma.project.count({ where: { status: 'ACTIVE' } }),
      this.prisma.enrollment.groupBy({ by: ['source'], _count: true, where: { revokedAt: null } }),
      // Doanh thu theo dòng tiền (giống mục Báo cáo): tiền vào theo ngày trả, tiền hoàn trừ vào ngày hoàn
      this.prisma.payment.aggregate({ _sum: { amountVnd: true } }),
      this.prisma.payment.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true, amountVnd: true } }),
      this.prisma.discussion.findMany({ where: { parentId: null }, select: { id: true } }),
      this.prisma.mediaAsset.count({ where: { status: { in: ['UPLOADED', 'PROCESSING'] } } }),
      this.prisma.dataRequest.count({ where: { status: 'OPEN' } }),
      this.prisma.reconciliationRun.findFirst({ orderBy: { createdAt: 'desc' } }),
      this.prisma.enrollment.groupBy({ by: ['courseId'], _count: true, where: { revokedAt: null }, orderBy: { _count: { courseId: 'desc' } }, take: 5 }),
    ]);
    const replied = new Set((await this.prisma.discussion.findMany({ where: { parentId: { in: unanswered.map((d) => d.id) }, isStaff: true }, select: { parentId: true } })).map((r) => r.parentId));
    const days: { day: string; revenueVnd: number; orders: number }[] = [];
    for (let i = 29; i >= 0; i--) days.push({ day: vnDay(new Date(Date.now() - i * 86400_000)), revenueVnd: 0, orders: 0 });
    for (const p of recentPaid) {
      const d = days.find((x) => x.day === vnDay(p.createdAt));
      if (d) { d.revenueVnd += Number(p.amountVnd); if (p.amountVnd > 0n) d.orders++; }
    }
    const titles = await this.prisma.course.findMany({ where: { id: { in: topCourses.map((t) => t.courseId) } }, select: { id: true, title: true } });
    if (u.role === 'INSTRUCTOR') {
      // Giảng viên: chỉ số liệu các khóa mình phụ trách, không có doanh thu, đơn hàng, đối soát của công ty
      const [myEnroll, myTop, myQuestions] = await Promise.all([
        this.prisma.enrollment.groupBy({ by: ['source'], _count: true, where: { revokedAt: null, courseId: { in: mine } } }),
        this.prisma.enrollment.groupBy({ by: ['courseId'], _count: true, where: { revokedAt: null, courseId: { in: mine } }, orderBy: { _count: { courseId: 'desc' } }, take: 5 }),
        this.prisma.discussion.findMany({ where: { parentId: null, courseId: { in: mine } }, select: { id: true } }),
      ]);
      const myTitles = await this.prisma.course.findMany({ where: { id: { in: myTop.map((t) => t.courseId) } }, select: { id: true, title: true } });
      const answered = new Set((await this.prisma.discussion.findMany({ where: { parentId: { in: myQuestions.map((d) => d.id) }, isStaff: true }, select: { parentId: true } })).map((r) => r.parentId));
      return {
        learners: (await this.prisma.enrollment.findMany({ where: { revokedAt: null, courseId: { in: mine } }, distinct: ['userId'], select: { userId: true } })).length,
        paidOrders: null, pendingTransfers: null, activeProjects: projects, revenueVnd: null,
        revenue30d: days.map((d) => ({ day: d.day, revenueVnd: 0, orders: 0 })),
        enrollmentsBySource: Object.fromEntries(myEnroll.map((e) => [e.source, e._count])),
        unansweredQuestions: myQuestions.filter((d) => !answered.has(d.id)).length, toGrade, mediaProcessing, openDataRequests: null, lastReconciliation: null,
        topCourses: myTop.map((t) => ({ title: myTitles.find((x) => x.id === t.courseId)?.title ?? '', enrollments: t._count })),
      };
    }
    const queue = u.role === 'ADMIN' ? await this.queueHealth() : null;
    const [unmatchedBank, awaitingApproval, duplicatePaid, unpaidProjects] = await Promise.all([
      this.prisma.bankTransaction.count({ where: { status: 'UNMATCHED' } }),
      this.prisma.order.count({ where: { transferClaimedById: { not: null }, status: { in: ['PENDING', 'EXPIRED', 'CANCELLED'] } } }),
      this.prisma.order.count({ where: { status: 'PAID', duplicateOfCode: { not: null } } }),
      // Dự án đang chạy quá 30 ngày mà chưa ghi nhận thanh toán hợp đồng
      this.prisma.project.count({ where: { status: 'ACTIVE', contractPaid: false, startsAt: { lt: new Date(Date.now() - 30 * 86400_000) } } }),
    ]);
    return {
      queue, unmatchedBank, awaitingApproval, duplicatePaid, unpaidProjects,
      learners, paidOrders: paid, pendingTransfers, activeProjects: projects,
      revenueVnd: revenue._sum.amountVnd ?? 0n, revenue30d: days,
      enrollmentsBySource: Object.fromEntries(enrollments.map((e) => [e.source, e._count])),
      unansweredQuestions: unanswered.filter((d) => !replied.has(d.id)).length, toGrade, mediaProcessing, openDataRequests: openRequests,
      lastReconciliation: lastRecon ? { forDate: lastRecon.forDate, checked: lastRecon.checked, mismatched: lastRecon.mismatched } : null,
      topCourses: topCourses.map((t) => ({ title: titles.find((x) => x.id === t.courseId)?.title ?? '', enrollments: t._count })),
    };
  }

  /** Tình trạng worker và hàng chờ lỗi (sự kiện đã thử hết số lần mà vẫn lỗi). */
  private async queueHealth() {
    const [beat, dead, stuck] = await Promise.all([
      this.redis.get(WORKER_BEAT_KEY),
      this.prisma.outboxEvent.count({ where: { deadAt: { not: null }, processedAt: null } }),
      this.prisma.outboxEvent.count({ where: { processedAt: null, deadAt: null, createdAt: { lt: new Date(Date.now() - 10 * 60_000) } } }),
    ]);
    return { workerBeatAt: beat, workerOk: !!beat, dead, stuck };
  }

  @Roles() @Get('system/queue')
  async queue() {
    const events = await this.prisma.outboxEvent.findMany({
      where: { OR: [{ deadAt: { not: null }, processedAt: null }, { processedAt: null, createdAt: { lt: new Date(Date.now() - 10 * 60_000) } }] },
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, type: true, createdAt: true, publishedAt: true, attempts: true, deadAt: true, lastError: true },
    });
    return { ...(await this.queueHealth()), events };
  }

  /** Chạy lại một sự kiện trong hàng chờ lỗi (sau khi đã sửa nguyên nhân, ví dụ nhà cung cấp hóa đơn hết lỗi). */
  @Roles() @Post('system/queue/:id/replay')
  async replay(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    const r = await this.prisma.outboxEvent.updateMany({ where: { id, processedAt: null }, data: { deadAt: null, publishedAt: null, lastError: null } });
    if (!r.count) throw new NotFoundException('Không tìm thấy sự kiện chưa xử lý');
    await this.audit.log(actor, 'system.replay_event', 'OutboxEvent', id);
    return { ok: true };
  }

  /** Thay khóa ký huy hiệu hoặc LTI (khi nghi lộ khóa, hoặc định kỳ). Khóa cũ vẫn công bố trong JWKS để kiểm tra chữ ký đã phát. */
  @Roles() @Post('keys/:purpose/rotate')
  async rotate(@Param('purpose') purpose: string, @CurrentUser() actor: AuthUser) {
    if (purpose !== 'badge' && purpose !== 'lti') throw new BadRequestException('Chọn badge hoặc lti');
    const r = await rotateKey(this.prisma, purpose);
    await this.audit.log(actor, 'system.rotate_key', 'ToolKey', r.kid, { purpose });
    return r;
  }

  @Roles() @Get('keys')
  async keys() {
    return this.prisma.toolKey.findMany({ orderBy: { createdAt: 'desc' }, select: { kid: true, purpose: true, createdAt: true, retiredAt: true } });
  }

  @Roles() @Get('users')
  async users(@Query('q') q?: string) {
    const us = await this.prisma.user.findMany({
      where: { deletedAt: null, ...(q ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { fullName: { contains: q, mode: 'insensitive' } }] } : {}) },
      orderBy: { createdAt: 'desc' }, take: 200,
      include: { org: { select: { name: true } }, _count: { select: { enrollments: true, orders: true, sessions: true, externalIdentities: true } } },
    });
    return us.map((u) => ({
      id: u.id, email: u.email, fullName: u.fullName, role: u.role, extraTimePercent: u.extraTimePercent, org: u.org?.name ?? null, createdAt: u.createdAt,
      enrollments: u._count.enrollments, orders: u._count.orders, sessions: u._count.sessions, needsPassword: !u.passwordHash, totpEnabled: !!u.totpEnabledAt, emailVerified: !!u.emailVerifiedAt,
      ssoLinked: u._count.externalIdentities > 0,
    }));
  }

  @Roles() @Patch('users/:id/role')
  async setRole(@Param('id') id: string, @Body() dto: RoleDto, @CurrentUser() actor: AuthUser) {
    if (id === actor.id) throw new BadRequestException('Không tự đổi vai trò của chính mình');
    await this.prisma.user.update({ where: { id }, data: { role: dto.role } });
    await this.prisma.session.deleteMany({ where: { userId: id } }); // đổi quyền thì đăng xuất mọi thiết bị
    await this.audit.log(actor, 'user.role', 'User', id, { role: dto.role });
    return { ok: true };
  }

  /** Đặt lại xác thực hai lớp cho nhân viên mất điện thoại: họ đăng nhập lại và bật TOTP mới. */
  @Roles() @Post('users/:id/totp-reset')
  resetTotp(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    return this.identity.adminResetTotp(actor, id);
  }

  /**
   * Gỡ tài khoản đăng nhập một lần (SSO) khỏi tài khoản LMS, ví dụ khi email bên WSO2 bị cấp lại cho người khác.
   * Phiên mở bằng SSO bị đăng xuất; lần đăng nhập SSO sau sẽ gắn lại theo email (nếu IdP xác nhận email).
   */
  @Roles() @Post('users/:id/sso-unlink')
  async ssoUnlink(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    const r = await this.prisma.externalIdentity.deleteMany({ where: { userId: id } });
    await this.prisma.session.deleteMany({ where: { userId: id, ssoSub: { not: null } } });
    await this.audit.log(actor, 'auth.sso_unlink', 'User', id, { removed: r.count });
    return { ok: true, removed: r.count };
  }

  /** Cộng thêm thời gian làm bài kiểm tra tính giờ cho một người học (WCAG 2.2.1). */
  @Roles() @Patch('users/:id/extra-time')
  async setExtraTime(@Param('id') id: string, @Body() dto: ExtraTimeDto, @CurrentUser() actor: AuthUser) {
    await this.prisma.user.update({ where: { id }, data: { extraTimePercent: dto.percent } });
    await this.audit.log(actor, 'user.extraTime', 'User', id, { percent: dto.percent });
    return { ok: true };
  }

  @Roles() @Get('data-requests')
  dataRequests() {
    return this.prisma.dataRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  /**
   * Xử lý yêu cầu xóa: ẩn danh hóa tài khoản, xóa ghi chú và phiên; giữ đơn hàng, hóa đơn
   * (nghĩa vụ lưu chứng từ kế toán) nhưng không còn gắn với tên, email thật.
   */
  @Roles() @Post('data-requests/:id/complete')
  async completeDelete(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    const r = await this.prisma.dataRequest.findUnique({ where: { id } });
    if (!r || r.status !== 'OPEN') throw new NotFoundException('Không tìm thấy yêu cầu đang mở');
    const { files } = await this.prisma.$transaction(async (tx) => {
      const out = await anonymizeUser(tx, r.userId);
      await tx.dataRequest.update({ where: { id }, data: { status: 'DONE', completedAt: new Date() } });
      await this.audit.log(actor, 'privacy.delete_done', 'User', r.userId, { files: out.files.length }, tx);
      return out;
    }, { timeout: 30_000 });
    // Tệp bài nộp và PDF chứng chỉ: xóa sau khi giao dịch xong; lỗi một tệp không làm hỏng việc xóa
    for (const k of files) await storage().remove(k).catch(() => {});
    return { ok: true, filesRemoved: files.length };
  }

  /** Hỏi đáp chờ trả lời, cho giảng viên. */
  @Roles('INSTRUCTOR') @Get('discussions')
  async discussions(@CurrentUser() u: AuthUser) {
    // Giảng viên chỉ thấy câu hỏi trong khóa mình phụ trách
    const mine = u.role === 'INSTRUCTOR' ? { courseId: { in: (await this.prisma.course.findMany({ where: ownedCourses(u), select: { id: true } })).map((c) => c.id) } } : {};
    const top = await this.prisma.discussion.findMany({ where: { parentId: null, ...mine }, orderBy: { createdAt: 'desc' }, take: 100 });
    const replies = await this.prisma.discussion.findMany({ where: { parentId: { in: top.map((t) => t.id) } }, orderBy: { createdAt: 'asc' } });
    const courses = await this.prisma.course.findMany({ where: { id: { in: [...new Set(top.map((t) => t.courseId))] } }, select: { id: true, title: true, slug: true, versions: true, publishedVersionId: true } });
    return top.map((t) => {
      const c = courses.find((x) => x.id === t.courseId);
      const v: any = c?.versions.find((x) => x.id === c.publishedVersionId)?.content;
      const lesson = v?.sections.flatMap((s: any) => s.lessons).find((l: any) => l.id === t.lessonId);
      const rs = replies.filter((r) => r.parentId === t.id);
      return { ...t, course: c?.title, courseSlug: c?.slug, lesson: lesson?.title ?? '', replies: rs, answered: rs.some((r) => r.isStaff) };
    });
  }

  @Roles('INSTRUCTOR') @Post('discussions/:id/reply')
  async reply(@Param('id') id: string, @Body() dto: ReplyDto, @CurrentUser() u: AuthUser) {
    const p = await this.prisma.discussion.findUnique({ where: { id } });
    if (!p || p.parentId) throw new NotFoundException();
    await courseForEdit(this.prisma, u, p.courseId);
    return this.prisma.discussion.create({ data: { id: newId(), courseId: p.courseId, lessonId: p.lessonId, userId: u.id, authorName: u.fullName, isStaff: true, parentId: id, body: dto.body } });
  }

  @Roles() @Get('audit')
  async audit_(@Query() q: Record<string, string>, @Res({ passthrough: true }) res: Response) {
    const pg = paging(q);
    const term = (q.q ?? '').trim().slice(0, 100);
    const where: any = {
      ...(pg.createdAt ? { createdAt: pg.createdAt } : {}),
      ...(q.action ? { action: { startsWith: q.action.slice(0, 60) } } : {}),
      ...(term ? { OR: [{ actorEmail: { contains: term.toLowerCase() } }, { entityId: term }, { action: { contains: term } }] } : {}),
    };
    res.setHeader('X-Total-Count', String(await this.prisma.auditLog.count({ where })));
    return this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: pg.skip, take: pg.take });
  }

  /** Hộp thư mô phỏng: demo không gửi email thật, worker ghi email vào đây. */
  @Roles() @Get('mailbox')
  mailbox(@Query('to') to?: string) {
    return this.prisma.outgoingEmail.findMany({ where: to ? { to: to.trim().toLowerCase() } : {}, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Roles() @Get('outbox')
  outbox() {
    return this.prisma.outboxEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
  }
}
