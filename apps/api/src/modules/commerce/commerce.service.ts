import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { OutboxService } from '../../common/outbox.service.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import type { AuthUser } from '../../common/auth.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import type { PaymentMethod } from '../../generated/prisma/enums.js';
import * as vnpay from './vnpay.js';

const cfg = () => ({
  mode: process.env.VNPAY_MODE ?? 'mock',
  tmnCode: process.env.VNPAY_TMN_CODE ?? 'DEMO0001',
  secret: process.env.VNPAY_HASH_SECRET ?? 'dev-only',
  payUrl: process.env.VNPAY_PAY_URL ?? 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  web: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
});

@Injectable()
export class CommerceService {
  private log = new Logger('Commerce');
  constructor(
    private prisma: PrismaService, private outbox: OutboxService, private audit: AuditService,
    private enroll: EnrollmentService,
  ) {}

  private newOrderCode(): string {
    const d = vnpay.vnTime(new Date()).slice(2, 8); // yyMMdd
    return `LMS${d}${String(randomInt(1_000_000)).padStart(6, '0')}`;
  }

  async quote(slug: string, couponCode?: string) {
    const course = await this.prisma.course.findUnique({ where: { slug } });
    if (!course || course.status !== 'PUBLISHED' || course.accessMode !== 'PAID') {
      throw new BadRequestException('Khóa học này không bán lẻ');
    }
    let discount = 0n;
    let coupon = null as null | { code: string; percentOff: number };
    if (couponCode) {
      const c = await this.prisma.coupon.findUnique({ where: { code: couponCode.trim().toUpperCase() } });
      if (!c || (c.expiresAt && c.expiresAt < new Date()) || (c.maxRedemptions != null && c.redeemedCount >= c.maxRedemptions)) {
        throw new BadRequestException('Mã giảm giá không hợp lệ hoặc đã hết lượt');
      }
      discount = (course.priceVnd * BigInt(c.percentOff)) / 100n;
      coupon = { code: c.code, percentOff: c.percentOff };
    }
    return { course, subtotal: course.priceVnd, discount, total: course.priceVnd - discount, coupon };
  }

  async createOrder(user: AuthUser, slug: string, method: 'VNPAY' | 'BANK_TRANSFER', couponCode: string | undefined, ip: string) {
    const q = await this.quote(slug, couponCode);
    if (await this.enroll.hasAccess(user.id, q.course.id)) throw new ConflictException('Bạn đã có quyền học khóa này');

    const finalMethod: PaymentMethod = q.total === 0n ? 'FREE_COUPON' : method;
    const code = this.newOrderCode();
    const order = await this.prisma.$transaction(async (tx) => {
      const o = await tx.order.create({
        data: {
          id: newId(), orgId: q.course.orgId, code, userId: user.id, method: finalMethod,
          subtotalVnd: q.subtotal, discountVnd: q.discount, totalVnd: q.total, couponCode: q.coupon?.code,
          items: { create: [{ id: newId(), courseId: q.course.id, titleSnapshot: q.course.title, priceVnd: q.course.priceVnd }] },
        },
      });
      if (finalMethod === 'FREE_COUPON') await this.markPaid(tx, o.id, 'FREE_COUPON', null, { coupon: q.coupon?.code });
      return o;
    });

    if (finalMethod === 'VNPAY') {
      const c = cfg();
      const returnUrl = `${c.web}/orders/${code}`;
      const url = vnpay.buildPaymentUrl({
        payUrl: c.mode === 'mock' ? `${c.web}/mock-vnpay` : c.payUrl,
        tmnCode: c.tmnCode, secret: c.secret, txnRef: code, amountVnd: q.total,
        orderInfo: `Thanh toan don hang ${code}`, returnUrl, ipAddr: ip,
      });
      return { code: order.code, method: finalMethod, payUrl: url };
    }
    return { code: order.code, method: finalMethod, payUrl: null };
  }

  /** Chuyển đơn sang Đã thanh toán, ghi Payment và sự kiện outbox trong CÙNG giao dịch. */
  private async markPaid(tx: Tx, orderId: string, method: PaymentMethod, providerTxnNo: string | null, raw: object, confirmedById?: string) {
    const o = await tx.order.update({
      where: { id: orderId },
      data: { status: 'PAID', paidAt: new Date(), confirmedById },
    });
    await tx.payment.create({ data: { id: newId(), orderId, method, providerTxnNo, amountVnd: o.totalVnd, raw } });
    if (o.couponCode) await tx.coupon.update({ where: { code: o.couponCode }, data: { redeemedCount: { increment: 1 } } });
    await this.outbox.add(tx, { type: 'OrderPaid', payload: { orderId } });
  }

  /** Khóa dòng đơn hàng để hai IPN đến cùng lúc không xử lý trùng. */
  private async lockOrder(tx: Tx, where: { code?: string; id?: string }) {
    const rows = where.code
      ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE code = ${where.code} FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE id = ${where.id}::uuid FOR UPDATE`;
    if (!rows.length) return null;
    return tx.order.findUnique({ where: { id: rows[0].id } });
  }

  /**
   * IPN: VNPay gọi máy chủ-tới-máy chủ. Đây là nơi DUY NHẤT xác nhận thanh toán VNPay.
   * Trả RspCode theo tài liệu VNPay; lần gọi lặp lại trả 02 mà không xử lý lại.
   */
  async handleIpn(query: Record<string, string>) {
    const c = cfg();
    if (!vnpay.verify(query, c.secret)) return { RspCode: '97', Message: 'Invalid signature' };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const o = await this.lockOrder(tx, { code: query.vnp_TxnRef });
        if (!o) return { RspCode: '01', Message: 'Order not found' };
        if (BigInt(query.vnp_Amount) !== o.totalVnd * 100n) return { RspCode: '04', Message: 'Invalid amount' };
        if (o.status !== 'PENDING') return { RspCode: '02', Message: 'Order already confirmed' };
        if (query.vnp_ResponseCode === '00' && query.vnp_TransactionStatus === '00') {
          await this.markPaid(tx, o.id, 'VNPAY', query.vnp_TransactionNo, query);
        } else {
          await tx.order.update({ where: { id: o.id }, data: { status: 'CANCELLED' } });
        }
        return { RspCode: '00', Message: 'Confirm Success' };
      });
    } catch (e) {
      this.log.error(e);
      return { RspCode: '99', Message: 'Unknown error' };
    }
  }

  async getOrder(code: string, user: AuthUser) {
    const o = await this.prisma.order.findUnique({ where: { code }, include: { items: true } });
    if (!o || (o.userId !== user.id && !['ADMIN', 'ACCOUNTANT'].includes(user.role))) throw new NotFoundException('Không tìm thấy đơn hàng');
    const course = await this.prisma.course.findUnique({ where: { id: o.items[0].courseId }, select: { slug: true } });
    return {
      code: o.code, status: o.status, method: o.method, subtotalVnd: o.subtotalVnd, discountVnd: o.discountVnd,
      totalVnd: o.totalVnd, couponCode: o.couponCode, createdAt: o.createdAt, paidAt: o.paidAt,
      items: o.items.map((i) => ({ title: i.titleSnapshot, priceVnd: i.priceVnd })), courseSlug: course?.slug,
      // Có quyền học chưa: worker cấp quyền từ outbox, có thể trễ vài giây sau khi đơn đã thanh toán
      accessGranted: course ? await this.enroll.hasAccess(o.userId, o.items[0].courseId) : false,
      bank: o.method === 'BANK_TRANSFER' ? {
        bankName: process.env.BANK_NAME, accountNo: process.env.BANK_ACCOUNT_NO,
        accountName: process.env.BANK_ACCOUNT_NAME, content: o.code, amountVnd: o.totalVnd,
      } : null,
    };
  }

  async confirmTransfer(actor: AuthUser, orderId: string, note: string) {
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, { id: orderId });
      if (!o) throw new NotFoundException('Không tìm thấy đơn hàng');
      if (o.method !== 'BANK_TRANSFER') throw new BadRequestException('Đơn này không thanh toán bằng chuyển khoản');
      if (o.status !== 'PENDING') throw new ConflictException('Đơn đã được xử lý');
      await this.markPaid(tx, o.id, 'BANK_TRANSFER', `CK-${o.code}`, { note }, actor.id);
      await this.audit.log(actor, 'order.confirm_transfer', 'Order', o.id, { code: o.code, note }, tx);
    });
    return { ok: true };
  }

  // ─── Cổng VNPay giả lập (chỉ khi VNPAY_MODE=mock) ───

  assertMock() {
    if (cfg().mode !== 'mock') throw new ForbiddenException('Cổng giả lập đã tắt');
  }

  /**
   * Giả lập việc VNPay làm sau khi khách bấm thanh toán: gọi IPN về máy chủ bằng HTTP
   * với tham số có chữ ký thật, rồi trả về Return URL để trình duyệt chuyển hướng.
   */
  async mockComplete(query: Record<string, string>, success: boolean) {
    this.assertMock();
    const c = cfg();
    if (!vnpay.verify(query, c.secret)) throw new BadRequestException('Chữ ký yêu cầu thanh toán không hợp lệ');
    const result: Record<string, string> = {
      vnp_Amount: query.vnp_Amount,
      vnp_BankCode: 'NCB',
      vnp_CardType: 'ATM',
      vnp_OrderInfo: query.vnp_OrderInfo,
      vnp_PayDate: vnpay.vnTime(new Date()),
      vnp_ResponseCode: success ? '00' : '24',
      vnp_TmnCode: query.vnp_TmnCode,
      vnp_TransactionNo: String(14000000 + randomInt(999999)),
      vnp_TransactionStatus: success ? '00' : '02',
      vnp_TxnRef: query.vnp_TxnRef,
    };
    const qs = `${vnpay.encodeParams(result)}&vnp_SecureHash=${vnpay.sign(result, c.secret)}`;
    const port = process.env.PORT ?? '4000';
    const ipn = await fetch(`http://127.0.0.1:${port}/payments/vnpay/ipn?${qs}`).then((r) => r.json());
    return { ipn, redirect: `${query.vnp_ReturnUrl}?${qs}` };
  }
}
