import { vnpayHashSecret } from '../../common/config.js';
import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, Public, Roles, type AuthUser } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { CommerceService, type OrderSelection } from './commerce.service.js';
import * as vnpay from './vnpay.js';

class CreateOrderDto {
  /** Mua một khóa (giữ cho trang thanh toán cũ) */
  @IsOptional() @IsString() @MaxLength(120) courseSlug?: string;
  /** Mua nhiều khóa (giỏ hàng) */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) courseSlugs?: string[];
  /** Mua combo */
  @IsOptional() @IsString() @MaxLength(120) bundleSlug?: string;
  @IsIn(['VNPAY', 'BANK_TRANSFER']) method: 'VNPAY' | 'BANK_TRANSFER';
  @IsOptional() @IsString() @MaxLength(40) couponCode?: string;
  @IsOptional() @IsString() @MaxLength(200) buyerCompany?: string;
  @IsOptional() @Matches(/^\d{10}(-\d{3})?$/, { message: 'Mã số thuế gồm 10 hoặc 13 chữ số' }) buyerTaxCode?: string;
}
class RepayDto {
  @IsOptional() @IsIn(['VNPAY', 'BANK_TRANSFER']) method?: 'VNPAY' | 'BANK_TRANSFER';
}
/** Chọn đúng một kiểu: một khóa, nhiều khóa hoặc combo. */
function selection(d: { courseSlug?: string; courseSlugs?: string[]; bundleSlug?: string }): OrderSelection {
  const kinds = [d.courseSlug ? 1 : 0, d.courseSlugs?.length ? 1 : 0, d.bundleSlug ? 1 : 0].reduce((a, b) => a + b, 0);
  if (kinds !== 1) throw new BadRequestException('Chọn một khóa, danh sách khóa hoặc một combo');
  return d.bundleSlug ? { bundleSlug: d.bundleSlug } : { courseSlugs: d.courseSlugs?.length ? d.courseSlugs : [d.courseSlug!] };
}
/** Trang danh sách quản trị: trang, cỡ trang, khoảng ngày (giờ Việt Nam). Tổng số dòng trả trong header X-Total-Count. */
export function paging(q: { page?: string; pageSize?: string; from?: string; to?: string }) {
  const page = Math.max(1, Math.min(10_000, Number.parseInt(q.page ?? '1', 10) || 1));
  const size = Math.max(1, Math.min(200, Number.parseInt(q.pageSize ?? '50', 10) || 50));
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const createdAt = {
    ...(q.from && re.test(q.from) ? { gte: new Date(`${q.from}T00:00:00+07:00`) } : {}),
    ...(q.to && re.test(q.to) ? { lt: new Date(new Date(`${q.to}T00:00:00+07:00`).getTime() + 86400_000) } : {}),
  };
  return { skip: (page - 1) * size, take: size, createdAt: Object.keys(createdAt).length ? createdAt : undefined };
}
class RefundDto {
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
}
class ReconcileDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}
class QuoteDto {
  @IsOptional() @IsString() @MaxLength(120) courseSlug?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) courseSlugs?: string[];
  @IsOptional() @IsString() @MaxLength(120) bundleSlug?: string;
  @IsOptional() @IsString() @MaxLength(40) couponCode?: string;
}
class MockDto {
  @IsString() @MaxLength(4000) query: string;
  @IsIn(['success', 'cancel']) result: 'success' | 'cancel';
}
class ConfirmDto {
  /** Số tiền ngân hàng báo đã nhận, phải đúng bằng số tiền đơn. */
  @IsInt() @Min(1) @Max(10_000_000_000) amountVnd: number;
  /** Mã giao dịch trên sao kê ngân hàng (FT..., mã tham chiếu). */
  @Matches(/^[A-Za-z0-9._-]{4,40}$/, { message: 'Mã giao dịch ngân hàng gồm 4 đến 40 chữ, số, dấu chấm, gạch' }) bankRef: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

@Controller()
export class CommerceController {
  constructor(private svc: CommerceService, private prisma: PrismaService) {}

  @Public() @Post('orders/quote')
  async quote(@Body() dto: QuoteDto) {
    const q = await this.svc.quote(selection(dto), dto.couponCode);
    return {
      title: q.bundle?.title ?? q.lines.map((l) => l.title).join(', '),
      items: q.lines.map((l) => ({ title: l.title, listPriceVnd: l.listPriceVnd, priceVnd: l.priceVnd, discountVnd: l.discountVnd, netVnd: l.netVnd })),
      listTotalVnd: q.listTotal, subtotalVnd: q.subtotal, discountVnd: q.discount, totalVnd: q.total, coupon: q.coupon,
      bundle: q.bundle ? { slug: q.bundle.slug, title: q.bundle.title } : null,
    };
  }

  @Post('orders')
  create(@Body() dto: CreateOrderDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const ip = (req.ip ?? '127.0.0.1').replace('::ffff:', '');
    return this.svc.createOrder(user, selection(dto), dto.method, dto.couponCode, ip, { company: dto.buyerCompany, taxCode: dto.buyerTaxCode });
  }

  /** Thanh toán lại đơn hết hạn hay bị hủy: tạo đơn mới cùng các khóa. */
  @Post('orders/:code/repay')
  repay(@Param('code') code: string, @Body() dto: RepayDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const ip = (req.ip ?? '127.0.0.1').replace('::ffff:', '');
    return this.svc.repay(user, code, dto.method, ip);
  }

  @Get('orders/:code')
  get(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.svc.getOrder(code, user);
  }

  @Get('me/orders')
  async mine(@CurrentUser() user: AuthUser) {
    return this.prisma.order.findMany({
      where: { userId: user.id }, orderBy: { createdAt: 'desc' },
      select: { code: true, status: true, method: true, totalVnd: true, createdAt: true, retryOfCode: true, items: { select: { titleSnapshot: true } } },
    });
  }

  /** IPN URL đăng ký với VNPay. Không cần đăng nhập, không cần header CSRF (là GET). */
  @Public() @SkipThrottle() @Get('payments/vnpay/ipn')
  ipn(@Query() q: Record<string, string>) {
    return this.svc.handleIpn(q);
  }

  /** Return URL chỉ để kiểm tra chữ ký hiển thị; KHÔNG đổi trạng thái đơn. */
  @Public() @Get('payments/vnpay/verify-return')
  verifyReturn(@Query() q: Record<string, string>) {
    return { validSignature: vnpay.verify(q, vnpayHashSecret()), responseCode: q.vnp_ResponseCode };
  }

  @Get('payments/vnpay/mock')
  async mockInfo(@Query() q: Record<string, string>) {
    this.svc.assertMock();
    return { valid: vnpay.verify(q, vnpayHashSecret()), amountVnd: Number(q.vnp_Amount) / 100, txnRef: q.vnp_TxnRef, orderInfo: q.vnp_OrderInfo, tmnCode: q.vnp_TmnCode };
  }

  @Post('payments/vnpay/mock')
  mock(@Body() dto: MockDto) {
    const q = Object.fromEntries(new URLSearchParams(dto.query).entries());
    return this.svc.mockComplete(q, dto.result === 'success');
  }

  // ─── Back-office: kế toán ───
  @Roles('ACCOUNTANT') @Get('admin/orders')
  async adminOrders(@Query() q: Record<string, string>, @Res({ passthrough: true }) res: Response) {
    const pg = paging(q);
    const STATUSES = ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'REFUNDED'], METHODS = ['VNPAY', 'BANK_TRANSFER', 'FREE_COUPON'];
    const term = (q.q ?? '').trim().slice(0, 100);
    const where: any = {
      ...(STATUSES.includes(q.status) ? { status: q.status } : {}), ...(METHODS.includes(q.method) ? { method: q.method } : {}),
      ...(pg.createdAt ? { createdAt: pg.createdAt } : {}),
      ...(q.awaiting === '1' ? { transferClaimedById: { not: null }, status: { in: ['PENDING', 'EXPIRED', 'CANCELLED'] } } : {}),
      ...(q.duplicate === '1' ? { duplicateOfCode: { not: null }, status: 'PAID' } : {}),
      ...(term ? { OR: [{ code: { contains: term.toUpperCase() } }, { user: { email: { contains: term.toLowerCase() } } }] } : {}),
    };
    res.setHeader('X-Total-Count', String(await this.prisma.order.count({ where })));
    const os = await this.prisma.order.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: pg.skip, take: pg.take,
      include: { user: { select: { email: true, fullName: true } }, items: { select: { titleSnapshot: true } }, invoice: { select: { number: true, status: true } } },
    });
    return os.map((o) => ({
      id: o.id, code: o.code, status: o.status, method: o.method, totalVnd: o.totalVnd, discountVnd: o.discountVnd, couponCode: o.couponCode,
      createdAt: o.createdAt, paidAt: o.paidAt, refundedAt: o.refundedAt, expiresAt: o.expiresAt, invoice: o.invoice,
      cancelReason: o.cancelReason, duplicateOfCode: o.duplicateOfCode, userId: o.userId,
      transfer: o.transferClaimedById ? { amountVnd: o.transferAmountVnd, ref: o.transferRef, claimedById: o.transferClaimedById, claimedAt: o.transferClaimedAt } : null,
      user: o.user, course: o.items.map((i) => i.titleSnapshot).join(', '), items: o.items.length, bundleId: o.bundleId, retryOfCode: o.retryOfCode,
    }));
  }

  @Roles('ACCOUNTANT') @Post('admin/orders/:id/confirm-transfer')
  confirm(@Param('id') id: string, @Body() dto: ConfirmDto, @CurrentUser() user: AuthUser) {
    return this.svc.confirmTransfer(user, id, { amountVnd: BigInt(dto.amountVnd), bankRef: dto.bankRef, note: dto.note ?? '' });
  }

  @Roles('ACCOUNTANT') @Post('admin/orders/:id/approve-transfer')
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.approveTransfer(user, id);
  }

  @Roles('ACCOUNTANT') @Post('admin/orders/:id/reject-transfer')
  reject(@Param('id') id: string, @Body() dto: RefundDto, @CurrentUser() user: AuthUser) {
    return this.svc.rejectTransfer(user, id, dto.reason);
  }

  @Roles('ACCOUNTANT') @Post('admin/orders/:id/refund')
  refund(@Param('id') id: string, @Body() dto: RefundDto, @CurrentUser() user: AuthUser) {
    return this.svc.refund(user, id, dto.reason);
  }

  @Roles('ACCOUNTANT') @Post('admin/orders/:id/resolve-from-gateway')
  resolve(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.resolveFromGateway(user, id);
  }

  @Roles('ACCOUNTANT') @Get('admin/reconciliation')
  runs() {
    return this.prisma.reconciliationRun.findMany({ orderBy: { createdAt: 'desc' }, take: 30 });
  }

  @Roles('ACCOUNTANT') @Post('admin/reconciliation')
  reconcile(@Body() dto: ReconcileDto) {
    return this.svc.reconcile(dto.date);
  }

  @Roles('ACCOUNTANT') @Get('admin/invoices')
  async invoices(@Query() q: Record<string, string>, @Res({ passthrough: true }) res: Response) {
    const pg = paging(q);
    const term = (q.q ?? '').trim().slice(0, 100);
    const where: any = {
      ...(pg.createdAt ? { createdAt: pg.createdAt } : {}),
      ...(['PENDING', 'ISSUED', 'FAILED', 'CANCELLED'].includes(q.status) ? { status: q.status } : {}),
      ...(term ? { OR: [{ number: { contains: term } }, { buyerName: { contains: term, mode: 'insensitive' } }, { order: { code: { contains: term.toUpperCase() } } }] } : {}),
    };
    res.setHeader('X-Total-Count', String(await this.prisma.invoice.count({ where })));
    return this.prisma.invoice.findMany({ where, orderBy: { createdAt: 'desc' }, skip: pg.skip, take: pg.take, include: { order: { select: { code: true } } } });
  }
}
