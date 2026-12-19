import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';

@Controller('admin')
export class AdminController {
  constructor(private prisma: PrismaService) {}

  @Roles('ACCOUNTANT', 'INSTRUCTOR') @Get('dashboard')
  async dashboard() {
    const [learners, paid, pendingTransfers, projects, enrollments, revenue] = await Promise.all([
      this.prisma.user.count({ where: { role: 'LEARNER' } }),
      this.prisma.order.count({ where: { status: 'PAID' } }),
      this.prisma.order.count({ where: { status: 'PENDING', method: 'BANK_TRANSFER' } }),
      this.prisma.project.count({ where: { status: 'ACTIVE' } }),
      this.prisma.enrollment.groupBy({ by: ['source'], _count: true, where: { revokedAt: null } }),
      this.prisma.order.aggregate({ _sum: { totalVnd: true }, where: { status: 'PAID' } }),
    ]);
    return {
      learners, paidOrders: paid, pendingTransfers, activeProjects: projects,
      revenueVnd: revenue._sum.totalVnd ?? 0n,
      enrollmentsBySource: Object.fromEntries(enrollments.map((e) => [e.source, e._count])),
    };
  }

  @Roles() @Get('audit')
  audit() {
    return this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  /** Hộp thư mô phỏng: demo không gửi email thật, worker ghi email vào đây. */
  @Roles() @Get('mailbox')
  mailbox() {
    return this.prisma.outgoingEmail.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Roles() @Get('outbox')
  outbox() {
    return this.prisma.outboxEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
  }
}
