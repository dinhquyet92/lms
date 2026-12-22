import { mockPaymentsAllowed, transferApprovalMode, vnpayHashSecret, vnpayMode } from '../../common/config.js';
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
import QRCode from 'qrcode';
import { GatewayError, vnpayGateway } from '../../adapters/payment-gateway.js';
import { vietqrPayload } from '../../adapters/vietqr.js';

/** Đơn VNPay quá 15 phút chưa trả thì hết hạn; chuyển khoản giữ 3 ngày. */
export const ORDER_TTL_MS = { VNPAY: 15 * 60_000, BANK_TRANSFER: 3 * 86400_000 };

const cfg = () => ({
  mode: vnpayMode(),
  tmnCode: process.env.VNPAY_TMN_CODE ?? 'DEMO0001',
  secret: vnpayHashSecret(),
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
    let coupon = null as null | { code: string; percentOff: number; maxPerUser: number };
    if (couponCode) {
      const c = await this.prisma.coupon.findUnique({ where: { code: couponCode.trim().toUpperCase() } });
      if (!c || (c.expiresAt && c.expiresAt < new Date()) || (c.maxRedemptions != null && c.redeemedCount >= c.maxRedemptions)) {
        throw new BadRequestException('Mã giảm giá không hợp lệ hoặc đã hết lượt');
      }
      discount = (course.priceVnd * BigInt(c.percentOff)) / 100n;
      coupon = { code: c.code, percentOff: c.percentOff, maxPerUser: c.maxPerUser };
    }
    return { course, subtotal: course.priceVnd, discount, total: course.priceVnd - discount, coupon };
  }

  async createOrder(user: AuthUser, slug: string, method: 'VNPAY' | 'BANK_TRANSFER', couponCode: string | undefined, ip: string, buyer?: { company?: string; taxCode?: string }) {
    const q = await this.quote(slug, couponCode);
    if (await this.enroll.hasAccess(user.id, q.course.id)) throw new ConflictException('Bạn đã có quyền học khóa này');

    const finalMethod: PaymentMethod = q.total === 0n ? 'FREE_COUPON' : method;
    const now = new Date();
    const r = await this.prisma.$transaction(async (tx) => {
      // Khóa theo (người mua, khóa học): bấm Mua hai lần cùng lúc cũng không sinh hai đơn chờ
      await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${`order:${user.id}:${q.course.id}`}))`;
      const pending = await tx.order.findMany({ where: { userId: user.id, status: 'PENDING', items: { some: { courseId: q.course.id } } } });
      // Chuyển khoản đang chờ với cùng giá: dùng lại đơn cũ, vì khách có thể đã chuyển tiền theo mã đơn đó
      const same = pending.find((p) => finalMethod === 'BANK_TRANSFER' && p.method === 'BANK_TRANSFER' && p.totalVnd === q.total && (p.couponCode ?? null) === (q.coupon?.code ?? null));
      if (same) return { order: same, reused: true };
      // Mỗi người chỉ một đơn chờ cho một khóa: đơn chờ cũ bị hủy và trả lượt mã giảm giá.
      // Nếu khách vẫn trả đơn cũ, IPN hay kế toán vẫn ghi nhận được và đơn được đánh dấu thu trùng để hoàn.
      for (const p of pending) {
        await tx.order.update({ where: { id: p.id }, data: { status: 'CANCELLED', cancelReason: 'Khách tạo đơn mới cho cùng khóa học' } });
        await this.releaseCoupon(tx, p.couponCode);
      }
      if (q.coupon) {
        const used = await tx.order.count({ where: { userId: user.id, couponCode: q.coupon.code, status: { in: ['PENDING', 'PAID'] } } });
        if (used >= q.coupon.maxPerUser) throw new BadRequestException('Bạn đã dùng hết số lượt của mã giảm giá này');
        // Giữ chỗ mã giảm giá bằng câu lệnh có điều kiện nguyên tử: nhiều người dùng cùng lúc cũng không vượt số lượt
        const n = await tx.$executeRaw`UPDATE "Coupon" SET "redeemedCount" = "redeemedCount" + 1
          WHERE code = ${q.coupon.code} AND ("maxRedemptions" IS NULL OR "redeemedCount" < "maxRedemptions")`;
        if (n !== 1) throw new BadRequestException('Mã giảm giá vừa hết lượt');
      }
      const o = await tx.order.create({
        data: {
          id: newId(), orgId: q.course.orgId, code: this.newOrderCode(), userId: user.id, method: finalMethod,
          subtotalVnd: q.subtotal, discountVnd: q.discount, totalVnd: q.total, couponCode: q.coupon?.code,
          buyerCompany: buyer?.company || null, buyerTaxCode: buyer?.taxCode || null,
          vnpCreateDate: finalMethod === 'VNPAY' ? vnpay.vnTime(now) : null,
          expiresAt: finalMethod === 'FREE_COUPON' ? null : new Date(now.getTime() + ORDER_TTL_MS[finalMethod as 'VNPAY' | 'BANK_TRANSFER']),
          items: { create: [{ id: newId(), courseId: q.course.id, titleSnapshot: q.course.title, priceVnd: q.course.priceVnd }] },
        },
      });
      if (finalMethod === 'FREE_COUPON') await this.markPaid(tx, o.id, 'FREE_COUPON', null, { coupon: q.coupon?.code });
      return { order: o, reused: false };
    });
    const order = r.order;
    if (order.method === 'VNPAY') {
      const url = vnpayGateway().buildPayUrl({
        txnRef: order.code, amountVnd: order.totalVnd, orderInfo: `Thanh toan don hang ${order.code}`, returnUrl: `${cfg().web}/orders/${order.code}`, ipAddr: ip, now,
      });
      return { code: order.code, method: order.method, payUrl: url };
    }
    return { code: order.code, method: order.method, payUrl: null, reused: r.reused };
  }

  /**
   * Chuyển đơn sang Đã thanh toán, ghi Payment và sự kiện outbox trong CÙNG giao dịch.
   * Đơn đã hết hạn hay bị hủy mà tiền vẫn về: lấy lại lượt mã giảm giá đã trả. Khách đã có quyền học
   * khóa này từ nguồn khác: vẫn ghi nhận tiền, đánh dấu thu trùng để kế toán hoàn.
   */
  private async markPaid(tx: Tx, orderId: string, method: PaymentMethod, providerTxnNo: string | null, raw: object, confirmedById?: string) {
    const cur = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (cur.couponCode && (cur.status === 'EXPIRED' || cur.status === 'CANCELLED')) {
      await tx.$executeRaw`UPDATE "Coupon" SET "redeemedCount" = "redeemedCount" + 1 WHERE code = ${cur.couponCode}`;
    }
    const courseIds = cur.items.map((i) => i.courseId);
    const other = await tx.order.findFirst({ where: { userId: cur.userId, status: 'PAID', id: { not: cur.id }, items: { some: { courseId: { in: courseIds } } } }, select: { code: true } });
    const now = new Date();
    const enr = other ? null : await tx.enrollment.findFirst({
      where: { userId: cur.userId, courseId: { in: courseIds }, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], NOT: { source: 'PURCHASE', sourceRef: cur.code } },
      select: { source: true, sourceRef: true },
    });
    const duplicateOfCode = other?.code ?? (enr ? `${enr.source}:${enr.sourceRef}` : null);
    const o = await tx.order.update({
      where: { id: orderId },
      data: { status: 'PAID', paidAt: now, confirmedById, duplicateOfCode },
    });
    await tx.payment.create({ data: { id: newId(), orderId, method, providerTxnNo, amountVnd: o.totalVnd, raw } });
    await this.outbox.add(tx, { type: 'OrderPaid', payload: { orderId } });
    if (duplicateOfCode) this.log.warn(`Đơn ${o.code} được trả trong khi khách đã có quyền học (${duplicateOfCode}): cần hoàn tiền`);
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
    if (!vnpayGateway().verifyCallback(query)) return { RspCode: '97', Message: 'Invalid signature' };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const o = await this.lockOrder(tx, { code: query.vnp_TxnRef });
        // Đơn không phải VNPay (chuyển khoản, 0 đồng) hay mã website khác: coi như không có đơn
        if (!o || o.method !== 'VNPAY' || query.vnp_TmnCode !== c.tmnCode) return { RspCode: '01', Message: 'Order not found' };
        if (BigInt(query.vnp_Amount) !== o.totalVnd * 100n) return { RspCode: '04', Message: 'Invalid amount' };
        if (o.status === 'PAID' || o.status === 'REFUNDED') return { RspCode: '02', Message: 'Order already confirmed' };
        if (query.vnp_ResponseCode === '00' && query.vnp_TransactionStatus === '00') {
          // Đơn đã hết hạn hay đã bị hủy (khách tạo đơn mới) mà VNPay vẫn báo trừ tiền: vẫn ghi nhận, vì khách đã mất tiền
          await this.markPaid(tx, o.id, 'VNPAY', query.vnp_TransactionNo, query);
        } else if (o.status === 'PENDING') {
          await tx.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', cancelReason: `VNPay báo không thành công (mã ${query.vnp_ResponseCode})` } });
          await this.releaseCoupon(tx, o.couponCode);
        }
        return { RspCode: '00', Message: 'Confirm Success' };
      });
    } catch (e) {
      this.log.error(e);
      return { RspCode: '99', Message: 'Unknown error' };
    }
  }

  async releaseCoupon(tx: Tx, code: string | null) {
    if (code) await tx.$executeRaw`UPDATE "Coupon" SET "redeemedCount" = GREATEST("redeemedCount" - 1, 0) WHERE code = ${code}`;
  }

  /** Việc định kỳ: đơn chờ quá hạn chuyển sang Hết hạn và trả lượt mã giảm giá. */
  async expireOrders() {
    const due = await this.prisma.order.findMany({ where: { status: 'PENDING', expiresAt: { lt: new Date() } }, select: { id: true } });
    for (const { id } of due) {
      await this.prisma.$transaction(async (tx) => {
        const o = await this.lockOrder(tx, { id });
        if (o?.status !== 'PENDING') return;
        await tx.order.update({ where: { id }, data: { status: 'EXPIRED' } });
        await this.releaseCoupon(tx, o.couponCode);
      });
    }
    return due.length;
  }

  /**
   * Hoàn tiền: thu hồi quyền học từ đơn này, ghi nhật ký. Việc chuyển tiền trả khách
   * làm ở cổng VNPay hoặc ngân hàng; LMS ghi nhận và đối chiếu.
   */
  async refund(actor: AuthUser, orderId: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, { id: orderId });
      if (!o) throw new NotFoundException('Không tìm thấy đơn hàng');
      if (o.status !== 'PAID') throw new ConflictException('Chỉ hoàn tiền được đơn đã thanh toán');
      if (o.totalVnd === 0n) throw new ConflictException('Đơn 0 đồng không có tiền để hoàn. Muốn thu hồi quyền học thì làm ở mục Người dùng.');
      await tx.order.update({ where: { id: o.id }, data: { status: 'REFUNDED', refundedAt: new Date(), refundReason: reason } });
      await tx.payment.create({ data: { id: newId(), orderId: o.id, method: o.method, providerTxnNo: `RF-${o.code}`, amountVnd: -o.totalVnd, raw: { reason } } });
      await this.enroll.revokeByRef('PURCHASE', o.code, tx);
      await this.outbox.add(tx, { type: 'OrderRefunded', payload: { orderId: o.id } });
      await this.audit.log(actor, 'order.refund', 'Order', o.id, { code: o.code, reason }, tx);
    });
    return { ok: true };
  }

  async getOrder(code: string, user: AuthUser) {
    const o = await this.prisma.order.findUnique({ where: { code }, include: { items: true, invoice: true } });
    if (!o || (o.userId !== user.id && !['ADMIN', 'ACCOUNTANT'].includes(user.role))) throw new NotFoundException('Không tìm thấy đơn hàng');
    const course = await this.prisma.course.findUnique({ where: { id: o.items[0].courseId }, select: { slug: true } });
    return {
      code: o.code, status: o.status, method: o.method, subtotalVnd: o.subtotalVnd, discountVnd: o.discountVnd,
      totalVnd: o.totalVnd, couponCode: o.couponCode, createdAt: o.createdAt, paidAt: o.paidAt,
      items: o.items.map((i) => ({ title: i.titleSnapshot, priceVnd: i.priceVnd })), courseSlug: course?.slug,
      // Có quyền học chưa: worker cấp quyền từ outbox, có thể trễ vài giây sau khi đơn đã thanh toán
      accessGranted: course ? await this.enroll.hasAccess(o.userId, o.items[0].courseId) : false,
      expiresAt: o.expiresAt, refundedAt: o.refundedAt, refundReason: o.refundReason,
      invoice: o.invoice ? { number: o.invoice.number, status: o.invoice.status, lookupCode: o.invoice.lookupCode } : null,
      duplicate: !!o.duplicateOfCode,
      bank: o.method === 'BANK_TRANSFER' ? await this.bankInfo(o.code, o.totalVnd) : null,
    };
  }

  /** Thông tin chuyển khoản kèm mã VietQR sinh tại chỗ (ảnh PNG dạng data URL). */
  private async bankInfo(code: string, amountVnd: bigint) {
    const bankBin = process.env.BANK_BIN ?? '';
    const accountNo = process.env.BANK_ACCOUNT_NO ?? '';
    const payload = bankBin && accountNo ? vietqrPayload({ bankBin, accountNo, amountVnd, addInfo: code }) : null;
    return {
      bankName: process.env.BANK_NAME, accountNo, accountName: process.env.BANK_ACCOUNT_NAME, content: code, amountVnd,
      sample: process.env.BANK_IS_SAMPLE !== 'false',
      qrDataUrl: payload ? await QRCode.toDataURL(payload, { margin: 1, width: 280, errorCorrectionLevel: 'M' }) : null,
    };
  }

  /**
   * Xác nhận tiền chuyển khoản đã về. Người xác nhận nhập số tiền ngân hàng báo và mã giao dịch ngân hàng,
   * không được là người mua. Chế độ hai người (mặc định): người thứ nhất ghi nhận, một người khác duyệt mới mở khóa học.
   */
  async confirmTransfer(actor: AuthUser, orderId: string, input: { amountVnd: bigint; bankRef: string; note: string }) {
    const bankRef = input.bankRef.trim().toUpperCase();
    return this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, { id: orderId });
      if (!o) throw new NotFoundException('Không tìm thấy đơn hàng');
      if (o.method !== 'BANK_TRANSFER') throw new BadRequestException('Đơn này không thanh toán bằng chuyển khoản');
      if (o.userId === actor.id) throw new ForbiddenException('Không tự xác nhận đơn hàng của chính mình');
      // Tiền về sau khi đơn hết hạn hay bị hủy (khách tạo đơn mới) vẫn xác nhận được
      if (!['PENDING', 'EXPIRED', 'CANCELLED'].includes(o.status)) throw new ConflictException('Đơn đã được xử lý');
      if (o.transferClaimedById) throw new ConflictException('Đơn đã được ghi nhận, đang chờ người khác duyệt');
      if (input.amountVnd !== o.totalVnd) throw new BadRequestException(`Số tiền nhận ${input.amountVnd} đ khác số tiền đơn ${o.totalVnd} đ. Liên hệ khách trước khi xác nhận.`);
      await this.assertBankRefFree(tx, bankRef, o.id);
      if (transferApprovalMode() === 'single') {
        await this.markPaid(tx, o.id, 'BANK_TRANSFER', bankRef, { note: input.note, amountVnd: String(input.amountVnd) }, actor.id);
        await tx.order.update({ where: { id: o.id }, data: { transferAmountVnd: input.amountVnd, transferRef: bankRef, transferClaimedById: actor.id, transferClaimedAt: new Date() } });
        await this.audit.log(actor, 'order.confirm_transfer', 'Order', o.id, { code: o.code, bankRef, note: input.note }, tx);
        return { ok: true, status: 'PAID' };
      }
      await tx.order.update({ where: { id: o.id }, data: { transferAmountVnd: input.amountVnd, transferRef: bankRef, transferClaimedById: actor.id, transferClaimedAt: new Date() } });
      await this.audit.log(actor, 'order.transfer_claim', 'Order', o.id, { code: o.code, bankRef, amountVnd: String(input.amountVnd), note: input.note }, tx);
      return { ok: true, status: 'AWAITING_APPROVAL' };
    });
  }

  /** Người thứ hai duyệt khoản chuyển khoản đã ghi nhận: khác người ghi nhận, khác người mua. */
  async approveTransfer(actor: AuthUser, orderId: string) {
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, { id: orderId });
      if (!o) throw new NotFoundException('Không tìm thấy đơn hàng');
      if (!o.transferClaimedById || !o.transferRef) throw new ConflictException('Đơn chưa được ghi nhận tiền về');
      if (!['PENDING', 'EXPIRED', 'CANCELLED'].includes(o.status)) throw new ConflictException('Đơn đã được xử lý');
      if (o.transferClaimedById === actor.id) throw new ForbiddenException('Người ghi nhận không tự duyệt; cần một kế toán hoặc quản trị khác');
      if (o.userId === actor.id) throw new ForbiddenException('Không tự duyệt đơn hàng của chính mình');
      await this.assertBankRefFree(tx, o.transferRef, o.id);
      await this.markPaid(tx, o.id, 'BANK_TRANSFER', o.transferRef, { claimedById: o.transferClaimedById, amountVnd: String(o.transferAmountVnd) }, actor.id);
      await this.audit.log(actor, 'order.transfer_approve', 'Order', o.id, { code: o.code, bankRef: o.transferRef }, tx);
    });
    return { ok: true };
  }

  /** Bỏ ghi nhận sai (nhầm số tiền, nhầm mã giao dịch) để ghi nhận lại. */
  async rejectTransfer(actor: AuthUser, orderId: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, { id: orderId });
      if (!o?.transferClaimedById || o.status === 'PAID' || o.status === 'REFUNDED') throw new ConflictException('Đơn không có khoản ghi nhận đang chờ duyệt');
      await tx.order.update({ where: { id: o.id }, data: { transferAmountVnd: null, transferRef: null, transferClaimedById: null, transferClaimedAt: null } });
      await this.audit.log(actor, 'order.transfer_reject', 'Order', o.id, { code: o.code, bankRef: o.transferRef, reason }, tx);
    });
    return { ok: true };
  }

  /** Một giao dịch ngân hàng chỉ xác nhận được một đơn. */
  private async assertBankRefFree(tx: Tx, bankRef: string, orderId: string) {
    const used = await tx.payment.findFirst({ where: { method: 'BANK_TRANSFER', providerTxnNo: bankRef } });
    const claimed = await tx.order.findFirst({ where: { transferRef: bankRef, id: { not: orderId }, status: { not: 'REFUNDED' } }, select: { code: true } });
    if (used || claimed) throw new ConflictException(`Mã giao dịch ngân hàng ${bankRef} đã dùng để xác nhận đơn ${claimed?.code ?? 'khác'}`);
  }

  /**
   * Xử lý giao dịch lệch: tra lại cổng VNPay, nếu cổng báo đã trừ tiền đúng số tiền thì ghi nhận
   * thanh toán và mở khóa học. Không tin dữ liệu từ trình duyệt, chỉ tin kết quả tra cứu phía cổng.
   */
  async resolveFromGateway(actor: AuthUser, orderId: string) {
    const pre = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!pre || pre.method !== 'VNPAY') throw new NotFoundException('Không tìm thấy đơn VNPay');
    const g = await vnpayGateway().query(pre.code, pre.vnpCreateDate ?? vnpay.vnTime(pre.createdAt), this.prisma)
      .catch((e) => { throw new ConflictException(e instanceof GatewayError ? e.message : 'Không tra cứu được VNPay, thử lại sau'); });
    if (!g.success) throw new ConflictException('VNPay không có giao dịch thành công cho đơn này');
    if (g.amountVnd !== pre.totalVnd) throw new ConflictException('Số tiền phía VNPay khác số tiền đơn hàng, cần liên hệ VNPay');
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, { id: orderId });
      if (!o || o.status === 'PAID' || o.status === 'REFUNDED') throw new ConflictException('Đơn đã được ghi nhận thanh toán');
      if (o.userId === actor.id) throw new ForbiddenException('Không tự xử lý đơn hàng của chính mình');
      await this.markPaid(tx, o.id, 'VNPAY', g.transactionNo ?? null, { source: 'reconciliation' }, actor.id);
      await this.audit.log(actor, 'order.resolve_gateway', 'Order', o.id, { code: o.code, transactionNo: g.transactionNo }, tx);
    });
    return { ok: true };
  }

  /**
   * Đối soát VNPay cho một ngày (giờ Việt Nam): mọi đơn VNPay tạo trong ngày được tra ở phía cổng
   * và so với trạng thái trong LMS. Lệch thì ghi lại để kế toán xử lý.
   */
  async reconcile(forDate: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(forDate)) throw new BadRequestException('Ngày không hợp lệ');
    const from = new Date(`${forDate}T00:00:00+07:00`);
    const to = new Date(from.getTime() + 86400_000);
    const orders = await this.prisma.order.findMany({ where: { method: 'VNPAY', createdAt: { gte: from, lt: to } }, orderBy: { createdAt: 'asc' } });
    const gw = vnpayGateway();
    const details: any[] = [];
    let matched = 0;
    for (const o of orders) {
      let g;
      try { g = await gw.query(o.code, o.vnpCreateDate ?? vnpay.vnTime(o.createdAt), this.prisma); } catch (e: any) {
        details.push({ id: o.id, code: o.code, lmsStatus: o.status, gatewayFound: false, gatewaySuccess: false, amountVnd: o.totalVnd, issue: `Không tra được VNPay: ${String(e.message).slice(0, 200)}` });
        continue;
      }
      const lmsPaid = o.status === 'PAID' || o.status === 'REFUNDED';
      let issue: string | null = null;
      if (g.success && !lmsPaid) issue = 'VNPay báo đã trừ tiền nhưng LMS chưa ghi nhận thanh toán';
      else if (!g.success && lmsPaid) issue = 'LMS ghi đã thanh toán nhưng VNPay không có giao dịch thành công';
      else if (g.success && g.amountVnd !== o.totalVnd) issue = `Số tiền lệch: LMS ${o.totalVnd}, VNPay ${g.amountVnd}`;
      if (issue) details.push({ id: o.id, code: o.code, lmsStatus: o.status, gatewayFound: g.found, gatewaySuccess: g.success, amountVnd: o.totalVnd, issue });
      else matched++;
    }
    return this.prisma.reconciliationRun.create({
      data: { id: newId(), forDate, checked: orders.length, matched, mismatched: details.length, details },
    });
  }

  // ─── Cổng VNPay giả lập (chỉ khi VNPAY_MODE=mock) ───

  assertMock() {
    if (!mockPaymentsAllowed()) throw new ForbiddenException('Cổng giả lập đã tắt');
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
    // Sổ giao dịch phía "VNPay" giả lập, để đối soát có cái mà so
    await this.prisma.mockGatewayTxn.upsert({
      where: { txnRef: query.vnp_TxnRef },
      update: { status: result.vnp_ResponseCode, transactionNo: result.vnp_TransactionNo, payDate: new Date() },
      create: { txnRef: query.vnp_TxnRef, transactionNo: result.vnp_TransactionNo, amountVnd: BigInt(query.vnp_Amount) / 100n, status: result.vnp_ResponseCode, payDate: new Date() },
    });
    const ipn = await fetch(`http://127.0.0.1:${port}/payments/vnpay/ipn?${qs}`).then((r) => r.json());
    return { ipn, redirect: `${query.vnp_ReturnUrl}?${qs}` };
  }
}
