import { vnpayHashSecret } from '../../common/config.js';
import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser, Public, Roles, type AuthUser } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { CommerceService } from './commerce.service.js';
import * as vnpay from './vnpay.js';

class CreateOrderDto {
  @IsString() @MaxLength(120) courseSlug: string;
  @IsIn(['VNPAY', 'BANK_TRANSFER']) method: 'VNPAY' | 'BANK_TRANSFER';
  @IsOptional() @IsString() @MaxLength(40) couponCode?: string;
  @IsOptional() @IsString() @MaxLength(200) buyerCompany?: string;
  @IsOptional() @Matches(/^\d{10}(-\d{3})?$/, { message: 'Mã số thuế gồm 10 hoặc 13 chữ số' }) buyerTaxCode?: string;
}
class RefundDto {
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
}
class ReconcileDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}
class QuoteDto {
  @IsString() @MaxLength(120) courseSlug: string;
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
    const q = await this.svc.quote(dto.courseSlug, dto.couponCode);
    return { title: q.course.title, subtotalVnd: q.subtotal, discountVnd: q.discount, totalVnd: q.total, coupon: q.coupon };
  }

  @Post('orders')
  create(@Body() dto: CreateOrderDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const ip = (req.ip ?? '127.0.0.1').replace('::ffff:', '');
    return this.svc.createOrder(user, dto.courseSlug, dto.method, dto.couponCode, ip, { company: dto.buyerCompany, taxCode: dto.buyerTaxCode });
  }

  @Get('orders/:code')
  get(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.svc.getOrder(code, user);
  }

  @Get('me/orders')
  async mine(@CurrentUser() user: AuthUser) {
    return this.prisma.order.findMany({
      where: { userId: user.id }, orderBy: { createdAt: 'desc' },
      select: { code: true, status: true, method: true, totalVnd: true, createdAt: true, items: { select: { titleSnapshot: true } } },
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
  async adminOrders(@Query('status') status?: string, @Query('method') method?: string) {
    const os = await this.prisma.order.findMany({
      where: { ...(status ? { status: status as any } : {}), ...(method ? { method: method as any } : {}) },
      orderBy: { createdAt: 'desc' }, take: 100,
      include: { user: { select: { email: true, fullName: true } }, items: { select: { titleSnapshot: true } }, invoice: { select: { number: true, status: true } } },
    });
    return os.map((o) => ({
      id: o.id, code: o.code, status: o.status, method: o.method, totalVnd: o.totalVnd, discountVnd: o.discountVnd, couponCode: o.couponCode,
      createdAt: o.createdAt, paidAt: o.paidAt, refundedAt: o.refundedAt, expiresAt: o.expiresAt, invoice: o.invoice,
      cancelReason: o.cancelReason, duplicateOfCode: o.duplicateOfCode, userId: o.userId,
      transfer: o.transferClaimedById ? { amountVnd: o.transferAmountVnd, ref: o.transferRef, claimedById: o.transferClaimedById, claimedAt: o.transferClaimedAt } : null,
      user: o.user, course: o.items[0]?.titleSnapshot,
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
  invoices() {
    return this.prisma.invoice.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { order: { select: { code: true } } } });
  }
}
