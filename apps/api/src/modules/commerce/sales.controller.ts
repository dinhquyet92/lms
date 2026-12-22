import { Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, Patch, Post, Query, Res, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { CurrentUser, NoCsrf, Public, Roles, type AuthUser } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { CommerceService } from './commerce.service.js';
import { paging } from './commerce.controller.js';
import { ReportsService } from './reports.service.js';
import { SalesService } from './sales.service.js';

class CartAddDto { @IsString() @MaxLength(120) courseSlug: string }
class CartQuoteDto { @IsOptional() @IsString() @MaxLength(40) couponCode?: string }
class CouponDto {
  @IsOptional() @IsString() @MaxLength(20) code?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) percentOff?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) amountOffVnd?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000_000) minOrderVnd?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) courseSlugs?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) maxRedemptions?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(100) maxPerUser?: number;
  @IsOptional() @IsString() @MaxLength(40) startsAt?: string | null;
  @IsOptional() @IsString() @MaxLength(40) expiresAt?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class BundleDto {
  @IsOptional() @IsString() @MaxLength(80) slug?: string;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(1000) summary?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000_000) priceVnd?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) courseSlugs?: string[];
  @IsOptional() @IsBoolean() published?: boolean;
}
class MatchDto { @IsString() @MaxLength(20) orderCode: string }

/** So sánh khóa bí mật thời gian hằng. */
function sameSecret(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

@Controller()
export class SalesController {
  constructor(private sales: SalesService, private commerce: CommerceService, private reports: ReportsService, private prisma: PrismaService) {}

  // ───── Giỏ hàng (học viên) ─────
  @Get('cart') cart(@CurrentUser() u: AuthUser) { return this.sales.cart(u); }
  @Post('cart/quote') quote(@CurrentUser() u: AuthUser, @Body() d: CartQuoteDto) { return this.sales.cart(u, d.couponCode); }
  @Get('cart/count') async count(@CurrentUser() u: AuthUser) { return { count: await this.sales.cartCount(u) }; }
  @Post('cart/items') add(@CurrentUser() u: AuthUser, @Body() d: CartAddDto) { return this.sales.addToCart(u, d.courseSlug); }
  @Delete('cart/items/:slug') remove(@CurrentUser() u: AuthUser, @Param('slug') slug: string) { return this.sales.removeFromCart(u, slug); }

  // ───── Combo (công khai) ─────
  @Public() @Get('bundles') bundles() { return this.sales.publicBundles(); }
  @Public() @Get('bundles/:slug') bundle(@Param('slug') slug: string, @CurrentUser() u?: AuthUser) { return this.sales.bundleDetail(slug, u); }

  // ───── Quản trị: combo, mã giảm giá ─────
  /** Khóa đang bán lẻ, để kế toán chọn khi giới hạn mã giảm giá hay soạn combo (kế toán không xem được danh sách khóa của giảng viên). */
  @Roles('ACCOUNTANT') @Get('admin/sellable-courses') sellable() { return this.sales.sellableCourses(); }
  @Roles('ACCOUNTANT') @Get('admin/bundles') adminBundles() { return this.sales.adminBundles(); }
  @Roles() @Post('admin/bundles') createBundle(@CurrentUser() u: AuthUser, @Body() d: BundleDto) { return this.sales.createBundle(u, d); }
  @Roles() @Patch('admin/bundles/:id') updateBundle(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: BundleDto) { return this.sales.updateBundle(u, id, d); }

  @Roles('ACCOUNTANT') @Get('admin/coupons') coupons() { return this.sales.adminCoupons(); }
  @Roles('ACCOUNTANT') @Post('admin/coupons') createCoupon(@CurrentUser() u: AuthUser, @Body() d: CouponDto) { return this.sales.createCoupon(u, d); }
  @Roles('ACCOUNTANT') @Patch('admin/coupons/:id') updateCoupon(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CouponDto) { return this.sales.updateCoupon(u, id, d); }

  // ───── Báo cáo ─────
  @Roles('ACCOUNTANT') @Get('admin/reports/revenue')
  revenue(@Query('from') f?: string, @Query('to') t?: string, @Query('groupBy') g?: string) {
    return this.reports.revenue(f, t, g === 'month' ? 'month' : 'day');
  }
  @Roles('ACCOUNTANT') @Get('admin/reports/courses')
  courses(@Query('from') f?: string, @Query('to') t?: string) { return this.reports.courses(f, t); }
  @Roles('ACCOUNTANT') @Get('admin/reports/export.xlsx')
  async exportXlsx(@Query('from') f: string | undefined, @Query('to') t: string | undefined, @Res() res: Response, @CurrentUser() u: AuthUser) {
    const x = await this.reports.xlsx(f, t);
    await this.prisma.auditLog.create({ data: { id: crypto.randomUUID(), actorId: u.id, actorEmail: u.email, action: 'report.export', entity: 'Report', entityId: 'revenue', data: { from: f ?? null, to: t ?? null } } });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${x.name}"`);
    res.send(x.buf);
  }

  // ───── Giao dịch ngân hàng ─────

  /**
   * Webhook SePay: SePay gọi mỗi khi tài khoản nhận tiền có biến động, kèm header "Authorization: Apikey <khóa>".
   * Không đặt BANK_WEBHOOK_KEY thì đường này không có.
   */
  @Public() @NoCsrf() @SkipThrottle() @Post('payments/bank/sepay') @HttpCode(200)
  async sepay(@Headers('authorization') auth: string | undefined, @Body() b: any) {
    const key = process.env.BANK_WEBHOOK_KEY ?? '';
    if (!key) throw new NotFoundException();
    const got = (auth ?? '').replace(/^Apikey\s+/i, '');
    if (!sameSecret(got, key)) throw new UnauthorizedException('Sai khóa webhook');
    if (!b || b.id == null || !b.transferAmount) return { success: false, message: 'Thiếu dữ liệu giao dịch' };
    const at = typeof b.transactionDate === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(b.transactionDate)
      ? new Date(`${b.transactionDate.replace(' ', 'T')}+07:00`) : new Date();
    const r = await this.commerce.applyBankTxn({
      provider: 'sepay', providerTxnId: String(b.id).slice(0, 64), accountNo: String(b.accountNumber ?? '').slice(0, 40),
      amountVnd: BigInt(Math.round(Number(b.transferAmount))), content: `${b.code ?? ''} ${b.content ?? ''}`.trim(),
      bankRef: b.referenceCode ? String(b.referenceCode).slice(0, 60) : null, txnAt: at, incoming: b.transferType !== 'out', raw: b,
    });
    return { success: true, ...r };
  }

  @Roles('ACCOUNTANT') @Get('admin/bank-transactions')
  async bankTxns(@Query() q: Record<string, string>, @Res({ passthrough: true }) res: Response) {
    const pg = paging(q);
    const where: any = { ...(['MATCHED', 'UNMATCHED', 'IGNORED'].includes(q.status) ? { status: q.status } : {}), ...(pg.createdAt ? { createdAt: pg.createdAt } : {}) };
    res.setHeader('X-Total-Count', String(await this.prisma.bankTransaction.count({ where })));
    const rows = await this.prisma.bankTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, skip: pg.skip, take: pg.take, omit: { raw: true } });
    const orders = await this.prisma.order.findMany({ where: { id: { in: rows.map((r) => r.orderId).filter(Boolean) as string[] } }, select: { id: true, code: true, status: true } });
    return rows.map((r) => ({ ...r, order: orders.find((o) => o.id === r.orderId) ?? null }));
  }

  @Roles('ACCOUNTANT') @Post('admin/bank-transactions/:id/match')
  match(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: MatchDto) { return this.commerce.matchBankTxn(u, id, d.orderCode); }

  @Roles('ACCOUNTANT') @Get('admin/bank-webhook')
  webhookInfo() {
    return { enabled: !!process.env.BANK_WEBHOOK_KEY, provider: 'sepay', path: '/api/payments/bank/sepay' };
  }
}
