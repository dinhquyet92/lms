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
import { applyCoupon, bundleLines, type CouponRule, PricingError, retailLines, sumOf } from './pricing.js';

/** Khách chọn mua: danh sách khóa lẻ, hoặc một combo. */
export interface BankTxnInput { provider: string; providerTxnId: string; accountNo: string; amountVnd: bigint; content: string; bankRef: string | null; txnAt: Date; incoming: boolean; raw: unknown }
export interface OrderSelection { courseSlugs?: string[]; bundleSlug?: string }
const MAX_ITEMS = 20;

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

  /** Các khóa trong đơn: lẻ (danh sách khóa) hoặc combo. Khóa phải đang bán lẻ (PAID, đã xuất bản). */
  async resolveItems(sel: OrderSelection) {
    if (sel.bundleSlug) {
      const b = await this.prisma.bundle.findUnique({ where: { slug: sel.bundleSlug }, include: { courses: { orderBy: { position: 'asc' } } } });
      if (!b || !b.published) throw new BadRequestException('Combo này không còn bán');
      const cs = await this.prisma.course.findMany({ where: { id: { in: b.courses.map((x) => x.courseId) } } });
      const ordered = b.courses.map((x) => cs.find((c) => c.id === x.courseId)!).filter(Boolean);
      if (ordered.length < 2 || ordered.some((c) => c.status !== 'PUBLISHED' || c.accessMode !== 'PAID')) throw new BadRequestException('Combo này tạm ngừng bán vì có khóa không còn bán lẻ');
      return { courses: ordered, bundle: b, lines: bundleLines(ordered, b.priceVnd), orgId: b.orgId };
    }
    const slugs = [...new Set(sel.courseSlugs ?? [])];
    if (!slugs.length) throw new BadRequestException('Đơn hàng chưa có khóa học nào');
    if (slugs.length > MAX_ITEMS) throw new BadRequestException(`Một đơn tối đa ${MAX_ITEMS} khóa`);
    const cs = await this.prisma.course.findMany({ where: { slug: { in: slugs } } });
    const ordered = slugs.map((sl) => cs.find((c) => c.slug === sl));
    if (ordered.some((c) => !c || c.status !== 'PUBLISHED' || c.accessMode !== 'PAID')) {
      throw new BadRequestException(slugs.length === 1 ? 'Khóa học này không bán lẻ' : 'Có khóa trong đơn không bán lẻ');
    }
    const courses = ordered as NonNullable<(typeof ordered)[number]>[];
    return { courses, bundle: null, lines: retailLines(courses), orgId: courses[0].orgId };
  }

  /** Kiểm tra mã giảm giá còn dùng được; trả luật tính tiền. */
  async couponRule(code: string): Promise<CouponRule & { maxPerUser: number }> {
    const c = await this.prisma.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
    const now = new Date();
    if (!c || !c.active || (c.startsAt && c.startsAt > now) || (c.expiresAt && c.expiresAt < now) || (c.maxRedemptions != null && c.redeemedCount >= c.maxRedemptions)) {
      throw new BadRequestException('Mã giảm giá không hợp lệ hoặc đã hết lượt');
    }
    return { code: c.code, percentOff: c.percentOff, amountOffVnd: c.amountOffVnd, minOrderVnd: c.minOrderVnd, courseIds: c.courseIds ?? [], maxPerUser: c.maxPerUser };
  }

  async quote(sel: OrderSelection, couponCode?: string) {
    const r = await this.resolveItems(sel);
    let lines = r.lines;
    let coupon = null as null | { code: string; percentOff: number; amountOffVnd: bigint | null; maxPerUser: number };
    if (couponCode) {
      const rule = await this.couponRule(couponCode);
      try { lines = applyCoupon(lines, rule).lines; } catch (e) { if (e instanceof PricingError) throw new BadRequestException(e.message); throw e; }
      coupon = { code: rule.code, percentOff: rule.percentOff, amountOffVnd: rule.amountOffVnd, maxPerUser: rule.maxPerUser };
    }
    return {
      ...r, lines, coupon,
      subtotal: sumOf(lines, 'priceVnd'), discount: sumOf(lines, 'discountVnd'), total: sumOf(lines, 'netVnd'), listTotal: sumOf(lines, 'listPriceVnd'),
    };
  }

  async createOrder(user: AuthUser, sel: OrderSelection, method: 'VNPAY' | 'BANK_TRANSFER', couponCode: string | undefined, ip: string, buyer?: { company?: string; taxCode?: string }, retryOfCode?: string) {
    const q = await this.quote(sel, couponCode);
    const owned: string[] = [];
    for (const c of q.courses) if (await this.enroll.hasAccess(user.id, c.id)) owned.push(c.title);
    if (owned.length) throw new ConflictException(q.courses.length === 1 ? 'Bạn đã có quyền học khóa này' : `Bạn đã có quyền học: ${owned.join(', ')}. Bỏ các khóa này khỏi đơn rồi thử lại.`);
    const courseIds = q.courses.map((c) => c.id);

    const finalMethod: PaymentMethod = q.total === 0n ? 'FREE_COUPON' : method;
    const now = new Date();
    const r = await this.prisma.$transaction(async (tx) => {
      // Khóa theo người mua: bấm Mua hai lần cùng lúc, hay mua lẻ và combo cùng lúc, cũng không sinh hai đơn chờ trùng khóa
      await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${`order:${user.id}`}))`;
      const pending = await tx.order.findMany({ where: { userId: user.id, status: 'PENDING', items: { some: { courseId: { in: courseIds } } } }, include: { items: { select: { courseId: true } } } });
      // Chuyển khoản đang chờ với cùng các khóa và cùng giá: dùng lại đơn cũ, vì khách có thể đã chuyển tiền theo mã đơn đó
      const sameSet = (p: { items: { courseId: string }[] }) => p.items.length === courseIds.length && p.items.every((i) => courseIds.includes(i.courseId));
      const same = pending.find((p) => finalMethod === 'BANK_TRANSFER' && p.method === 'BANK_TRANSFER' && p.totalVnd === q.total && sameSet(p)
        && (p.couponCode ?? null) === (q.coupon?.code ?? null) && (p.bundleId ?? null) === (q.bundle?.id ?? null));
      if (same) return { order: same, reused: true };
      // Mỗi khóa chỉ nằm trong một đơn chờ của một người: đơn chờ cũ có khóa trùng bị hủy và trả lượt mã giảm giá.
      // Nếu khách vẫn trả đơn cũ, IPN hay kế toán vẫn ghi nhận được và đơn được đánh dấu thu trùng để hoàn.
      for (const p of pending) {
        await tx.order.update({ where: { id: p.id }, data: { status: 'CANCELLED', cancelReason: 'Khách tạo đơn mới có cùng khóa học' } });
        await this.releaseCoupon(tx, p.couponCode);
      }
      if (q.coupon) {
        const used = await tx.order.count({ where: { userId: user.id, couponCode: q.coupon.code, status: { in: ['PENDING', 'PAID'] } } });
        if (used >= q.coupon.maxPerUser) throw new BadRequestException('Bạn đã dùng hết số lượt của mã giảm giá này');
        // Giữ chỗ mã giảm giá bằng câu lệnh có điều kiện nguyên tử: nhiều người dùng cùng lúc cũng không vượt số lượt
        const n = await tx.$executeRaw`UPDATE "Coupon" SET "redeemedCount" = "redeemedCount" + 1
          WHERE code = ${q.coupon.code} AND active AND ("maxRedemptions" IS NULL OR "redeemedCount" < "maxRedemptions")`;
        if (n !== 1) throw new BadRequestException('Mã giảm giá vừa hết lượt');
      }
      const o = await tx.order.create({
        data: {
          id: newId(), orgId: q.orgId, code: this.newOrderCode(), userId: user.id, method: finalMethod,
          subtotalVnd: q.subtotal, discountVnd: q.discount, totalVnd: q.total, couponCode: q.coupon?.code,
          buyerCompany: buyer?.company || null, buyerTaxCode: buyer?.taxCode || null, bundleId: q.bundle?.id ?? null, retryOfCode: retryOfCode ?? null,
          vnpCreateDate: finalMethod === 'VNPAY' ? vnpay.vnTime(now) : null,
          expiresAt: finalMethod === 'FREE_COUPON' ? null : new Date(now.getTime() + ORDER_TTL_MS[finalMethod as 'VNPAY' | 'BANK_TRANSFER']),
          items: { create: q.lines.map((l) => ({ id: newId(), courseId: l.courseId, titleSnapshot: l.title, listPriceVnd: l.listPriceVnd, priceVnd: l.priceVnd, discountVnd: l.discountVnd, netVnd: l.netVnd })) },
        },
      });
      // Khóa đã vào đơn thì ra khỏi giỏ
      await tx.cartItem.deleteMany({ where: { userId: user.id, courseId: { in: courseIds } } });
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
   * Thanh toán lại: đơn đã hết hạn, bị hủy (hay VNPay chưa trả xong) thì tạo đơn mới cùng các khóa, theo giá hiện tại.
   * Mã giảm giá cũ còn dùng được thì giữ, không thì bỏ và báo cho khách.
   */
  async repay(user: AuthUser, code: string, method: 'VNPAY' | 'BANK_TRANSFER' | undefined, ip: string) {
    const o = await this.prisma.order.findUnique({ where: { code }, include: { items: true } });
    if (!o || o.userId !== user.id) throw new NotFoundException('Không tìm thấy đơn hàng');
    const retriable = o.status === 'EXPIRED' || o.status === 'CANCELLED' || (o.status === 'PENDING' && o.method === 'VNPAY');
    if (!retriable) throw new ConflictException(o.status === 'PENDING' ? 'Đơn chuyển khoản vẫn đang chờ: chuyển khoản theo thông tin trên trang đơn hàng' : 'Đơn này không cần thanh toán lại');
    if (o.method === 'FREE_COUPON') throw new ConflictException('Đơn này không cần thanh toán lại');
    const bundle = o.bundleId ? await this.prisma.bundle.findUnique({ where: { id: o.bundleId } }) : null;
    const courses = await this.prisma.course.findMany({ where: { id: { in: o.items.map((i) => i.courseId) } }, select: { id: true, slug: true } });
    const sel: OrderSelection = bundle ? { bundleSlug: bundle.slug } : { courseSlugs: o.items.map((i) => courses.find((c) => c.id === i.courseId)?.slug ?? '') };
    let coupon = o.couponCode ?? undefined;
    let couponDropped = false;
    if (coupon) {
      try { await this.quote(sel, coupon); } catch (e) { if (e instanceof BadRequestException) { coupon = undefined; couponDropped = true; } else throw e; }
    }
    const pay = method ?? (o.method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'VNPAY');
    try {
      const r = await this.createOrder(user, sel, pay, coupon, ip, { company: o.buyerCompany ?? undefined, taxCode: o.buyerTaxCode ?? undefined }, o.code);
      return { ...r, couponDropped };
    } catch (e) {
      // Còn lượt cho mã (lượt riêng của khách đã hết vì đơn cũ đang chờ): thử lại không có mã
      if (coupon && e instanceof BadRequestException && /lượt/.test(String(e.message))) {
        const r = await this.createOrder(user, sel, pay, undefined, ip, { company: o.buyerCompany ?? undefined, taxCode: o.buyerTaxCode ?? undefined }, o.code);
        return { ...r, couponDropped: true };
      }
      throw e;
    }
  }

  /**
   * Chuyển đơn sang Đã thanh toán, ghi Payment và sự kiện outbox trong CÙNG giao dịch.
   * Đơn đã hết hạn hay bị hủy mà tiền vẫn về: lấy lại lượt mã giảm giá đã trả. Khách đã có quyền học
   * khóa này từ nguồn khác: vẫn ghi nhận tiền, đánh dấu thu trùng để kế toán hoàn.
   */
  async markPaid(tx: Tx, orderId: string, method: PaymentMethod, providerTxnNo: string | null, raw: object, confirmedById?: string) {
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
    const courses = await this.prisma.course.findMany({ where: { id: { in: o.items.map((i) => i.courseId) } }, select: { id: true, slug: true } });
    const bundle = o.bundleId ? await this.prisma.bundle.findUnique({ where: { id: o.bundleId }, select: { title: true, slug: true } }) : null;
    const items = await Promise.all(o.items.map(async (i) => {
      const slug = courses.find((c) => c.id === i.courseId)?.slug ?? null;
      // Có quyền học chưa: worker cấp quyền từ outbox, có thể trễ vài giây sau khi đơn đã thanh toán
      return { title: i.titleSnapshot, listPriceVnd: i.listPriceVnd, priceVnd: i.priceVnd, discountVnd: i.discountVnd, netVnd: i.netVnd, slug, accessGranted: slug ? await this.enroll.hasAccess(o.userId, i.courseId) : false };
    }));
    const retriable = o.method !== 'FREE_COUPON' && (o.status === 'EXPIRED' || o.status === 'CANCELLED' || (o.status === 'PENDING' && o.method === 'VNPAY'));
    return {
      code: o.code, status: o.status, method: o.method, subtotalVnd: o.subtotalVnd, discountVnd: o.discountVnd,
      totalVnd: o.totalVnd, couponCode: o.couponCode, createdAt: o.createdAt, paidAt: o.paidAt,
      items, bundle, courseSlug: items[0]?.slug,
      accessGranted: items.length > 0 && items.every((i) => i.accessGranted),
      expiresAt: o.expiresAt, refundedAt: o.refundedAt, refundReason: o.refundReason, cancelReason: o.cancelReason,
      invoice: o.invoice ? { number: o.invoice.number, status: o.invoice.status, lookupCode: o.invoice.lookupCode } : null,
      duplicate: !!o.duplicateOfCode, retriable, retryOfCode: o.retryOfCode,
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

  /**
   * Giao dịch ngân hàng báo về (webhook SePay): tìm mã đơn trong nội dung chuyển khoản, khớp đúng số tiền thì ghi nhận
   * thanh toán ngay, không cần kế toán (nguồn là ngân hàng, không phải người nhập tay). Không khớp thì để kế toán xử lý.
   * Lũy đẳng theo mã giao dịch của nhà cung cấp: báo lại nhiều lần chỉ xử lý một lần.
   */
  async applyBankTxn(t: BankTxnInput) {
    const exists = await this.prisma.bankTransaction.findUnique({ where: { provider_providerTxnId: { provider: t.provider, providerTxnId: t.providerTxnId } } });
    if (exists) return { status: exists.status, duplicate: true };
    const base = { id: newId(), provider: t.provider, providerTxnId: t.providerTxnId, accountNo: t.accountNo, amountVnd: t.amountVnd, content: t.content.slice(0, 500), bankRef: t.bankRef, txnAt: t.txnAt, raw: t.raw as object };
    const own = (process.env.BANK_ACCOUNT_NO ?? '').replace(/\s/g, '');
    if (!t.incoming) return this.saveTxn({ ...base, status: 'IGNORED', note: 'Tiền ra' });
    if (own && t.accountNo.replace(/\s/g, '') !== own) return this.saveTxn({ ...base, status: 'IGNORED', note: 'Không phải tài khoản nhận tiền của LMS' });
    const code = t.content.toUpperCase().replace(/[^A-Z0-9]/g, ' ').match(/LMS\d{12}/)?.[0];
    if (!code) return this.saveTxn({ ...base, status: 'UNMATCHED', note: 'Nội dung chuyển khoản không có mã đơn' });
    const bankRef = (t.bankRef || `${t.provider.toUpperCase()}-${t.providerTxnId}`).toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 40);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const o = await this.lockOrder(tx, { code });
        const miss = async (note: string, orderId?: string) => {
          await tx.bankTransaction.create({ data: { ...base, status: 'UNMATCHED', note, orderId: orderId ?? null } });
          return { status: 'UNMATCHED', note };
        };
        if (!o) return miss(`Không có đơn ${code}`);
        if (o.method !== 'BANK_TRANSFER') return miss(`Đơn ${code} không thanh toán bằng chuyển khoản`, o.id);
        if (o.status === 'PAID' || o.status === 'REFUNDED') return miss(`Đơn ${code} đã được ghi nhận trước đó: có thể khách chuyển hai lần, cần hoàn`, o.id);
        if (t.amountVnd !== o.totalVnd) return miss(`Số tiền ${t.amountVnd} đ khác số tiền đơn ${o.totalVnd} đ`, o.id);
        const used = await tx.payment.findFirst({ where: { method: 'BANK_TRANSFER', providerTxnNo: bankRef } });
        if (used) return miss(`Mã giao dịch ${bankRef} đã dùng cho đơn khác`, o.id);
        // Kế toán đã ghi nhận tay (đang chờ duyệt) với mã khác: giao dịch ngân hàng là nguồn tin cậy hơn, ghi đè
        await tx.order.update({ where: { id: o.id }, data: { transferAmountVnd: t.amountVnd, transferRef: bankRef, transferClaimedById: null, transferClaimedAt: new Date() } });
        await this.markPaid(tx, o.id, 'BANK_TRANSFER', bankRef, { source: t.provider, providerTxnId: t.providerTxnId, amountVnd: String(t.amountVnd) });
        await tx.bankTransaction.create({ data: { ...base, bankRef, status: 'MATCHED', orderId: o.id, note: `Tự ghi nhận đơn ${code}` } });
        await this.audit.log(null, 'order.transfer_auto', 'Order', o.id, { code, bankRef, provider: t.provider }, tx);
        return { status: 'MATCHED', order: code };
      });
    } catch (e: any) {
      // Hai lần báo cùng một giao dịch đến cùng lúc: lần sau vướng khóa duy nhất
      if (e?.code === 'P2002') return { status: 'DUPLICATE', duplicate: true };
      throw e;
    }
  }

  private async saveTxn(data: any) {
    await this.prisma.bankTransaction.create({ data });
    return { status: data.status, note: data.note };
  }

  /** Kế toán gắn tay một giao dịch ngân hàng chưa khớp vào một đơn: đi qua bước ghi nhận, người thứ hai duyệt như thường lệ. */
  async matchBankTxn(actor: AuthUser, txnId: string, orderCode: string) {
    const t = await this.prisma.bankTransaction.findUnique({ where: { id: txnId } });
    if (!t || t.status !== 'UNMATCHED') throw new ConflictException('Giao dịch không ở trạng thái chưa khớp');
    const o = await this.prisma.order.findUnique({ where: { code: orderCode.trim().toUpperCase() } });
    if (!o) throw new NotFoundException('Không tìm thấy đơn hàng');
    const bankRef = (t.bankRef || `${t.provider.toUpperCase()}-${t.providerTxnId}`).toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 40);
    const r = await this.confirmTransfer(actor, o.id, { amountVnd: t.amountVnd, bankRef, note: `Giao dịch ngân hàng ${t.provider} ${t.providerTxnId}` });
    await this.prisma.bankTransaction.update({ where: { id: t.id }, data: { status: 'MATCHED', orderId: o.id, note: `${actor.email} gắn vào đơn ${o.code}` } });
    return r;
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
    // Chuyển khoản: khi có webhook ngân hàng, mỗi đơn ghi nhận trong ngày phải có giao dịch ngân hàng tương ứng,
    // và mọi khoản tiền về chưa khớp đơn đều phải được kế toán xử lý.
    let checked = orders.length;
    if (process.env.BANK_WEBHOOK_KEY) {
      // Chỉ xét đơn ghi nhận từ khi ngân hàng bắt đầu báo về (trước đó kế toán đối chiếu sao kê bằng tay)
      const first = await this.prisma.bankTransaction.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
      const since = first && first.createdAt > from ? first.createdAt : from;
      const transfers = first ? await this.prisma.order.findMany({ where: { method: 'BANK_TRANSFER', paidAt: { gte: since, lt: to } } }) : [];
      const txns = await this.prisma.bankTransaction.findMany({ where: { OR: [{ orderId: { in: transfers.map((o) => o.id) } }, { txnAt: { gte: from, lt: to } }] } });
      checked += transfers.length;
      for (const o of transfers) {
        const t = txns.find((x) => x.orderId === o.id && x.status === 'MATCHED') ?? txns.find((x) => x.bankRef && x.bankRef === o.transferRef);
        if (!t) details.push({ id: o.id, code: o.code, lmsStatus: o.status, gatewayFound: false, gatewaySuccess: false, amountVnd: o.totalVnd, issue: 'Chuyển khoản đã ghi nhận nhưng không thấy giao dịch ngân hàng tương ứng' });
        else if (t.amountVnd !== o.totalVnd) details.push({ id: o.id, code: o.code, lmsStatus: o.status, gatewayFound: true, gatewaySuccess: true, amountVnd: o.totalVnd, issue: `Số tiền lệch: LMS ${o.totalVnd}, ngân hàng ${t.amountVnd}` });
        else matched++;
      }
      for (const t of txns.filter((x) => x.status === 'UNMATCHED' && x.txnAt >= from && x.txnAt < to)) {
        details.push({ id: t.orderId, code: t.bankRef ?? t.providerTxnId, lmsStatus: 'BANK', gatewayFound: true, gatewaySuccess: true, amountVnd: t.amountVnd, issue: `Tiền về chưa khớp đơn: ${t.note}` });
      }
    }
    return this.prisma.reconciliationRun.create({
      data: { id: newId(), forDate, checked, matched, mismatched: details.length, details },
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
