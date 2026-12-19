import { Logger } from '@nestjs/common';
import type { PrismaService } from '../common/prisma.service.js';
import type { EnrollmentService } from '../modules/enrollment/enrollment.service.js';
import { newId } from '../common/ids.js';
import { formatVnd } from '../common/money.js';

const log = new Logger('Worker');
const web = () => process.env.WEB_ORIGIN ?? 'http://localhost:3000';

/**
 * Mỗi bộ xử lý chạy đúng một lần cho mỗi sự kiện nhờ bảng ProcessedEvent
 * (ghi cùng giao dịch với tác dụng của nó), nên hàng đợi gửi lặp cũng không sinh trùng.
 */
async function once(prisma: PrismaService, eventId: string, handler: string, fn: (tx: any) => Promise<void>) {
  await prisma.$transaction(async (tx) => {
    const done = await tx.processedEvent.findUnique({ where: { eventId_handler: { eventId, handler } } });
    if (done) return;
    await fn(tx);
    await tx.processedEvent.create({ data: { eventId, handler } });
  });
}

export async function handleEvent(prisma: PrismaService, enroll: EnrollmentService, ev: { id: string; type: string; payload: any }) {
  if (ev.type === 'OrderPaid') {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: ev.payload.orderId }, include: { items: true, user: true } });
    // Enrollment: cấp quyền học
    await once(prisma, ev.id, 'enrollment.grant', async (tx) => {
      for (const it of order.items) {
        await enroll.grant({ userId: order.userId, courseId: it.courseId, orgId: order.orgId, source: 'PURCHASE', sourceRef: order.code }, tx);
      }
    });
    // Notification: email xác nhận
    await once(prisma, ev.id, 'notification.order_paid', async (tx) => {
      await tx.outgoingEmail.create({
        data: {
          id: newId(), to: order.user.email, subject: `Xác nhận thanh toán đơn ${order.code}`,
          body: `Cảm ơn bạn đã mua "${order.items.map((i) => i.titleSnapshot).join(', ')}".\nSố tiền: ${formatVnd(order.totalVnd)}.\nVào học: ${web()}/me`,
        },
      });
    });
    // Billing: hóa đơn điện tử sẽ gắn ở đây qua adapter (VNPT Invoice, Viettel, MISA); demo chỉ ghi log
    await once(prisma, ev.id, 'billing.invoice', async () => {
      log.log(`[Billing] Xếp hàng xuất hóa đơn cho đơn ${order.code} (demo: chưa nối nhà cung cấp)`);
    });
    log.log(`OrderPaid ${order.code}: đã cấp quyền học và gửi email`);
    return;
  }
  if (ev.type === 'EmailRequested') {
    await once(prisma, ev.id, 'notification.email', async (tx) => {
      await tx.outgoingEmail.create({ data: { id: newId(), to: ev.payload.to, subject: ev.payload.subject, body: ev.payload.body } });
    });
    return;
  }
  log.warn(`Sự kiện không có bộ xử lý: ${ev.type}`);
}

/** Hết hạn hợp đồng: chuyển dự án sang EXPIRED. Quyền học tự hết hạn nhờ expiresAt. */
export async function expireProjects(prisma: PrismaService) {
  const r = await prisma.project.updateMany({ where: { status: 'ACTIVE', endsAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
  if (r.count) log.log(`Đã chuyển ${r.count} dự án sang hết hạn`);
}
