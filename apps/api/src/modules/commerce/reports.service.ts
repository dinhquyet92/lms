import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../common/prisma.service.js';

/** Khoảng ngày theo giờ Việt Nam, [from, to] tính cả hai đầu. */
export function vnRange(from?: string, to?: string) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const t = to && re.test(to) ? to : today;
  const f = from && re.test(from) ? from : new Date(new Date(`${t}T00:00:00Z`).getTime() - 29 * 86400_000).toISOString().slice(0, 10);
  const start = new Date(`${f}T00:00:00+07:00`), end = new Date(new Date(`${t}T00:00:00+07:00`).getTime() + 86400_000);
  if (start >= end) throw new BadRequestException('Ngày bắt đầu phải trước ngày kết thúc');
  if (end.getTime() - start.getTime() > 731 * 86400_000) throw new BadRequestException('Mỗi báo cáo tối đa 2 năm');
  return { from: f, to: t, start, end };
}

/**
 * Báo cáo doanh thu theo dòng tiền: tiền vào tính theo ngày thanh toán, tiền hoàn tính theo ngày hoàn
 * (ghi âm), nên số của ngày đã qua không đổi khi hoàn tiền sau đó. Theo khóa: dùng tiền thu thực của từng dòng đơn
 * (đã chia giá combo và mã giảm giá).
 */
@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  async revenue(from?: string, to?: string, groupBy: 'day' | 'month' = 'day') {
    const r = vnRange(from, to);
    const fmt = groupBy === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
    const rows = await this.prisma.$queryRaw<{ period: string; gross: bigint; refunds: bigint; paid: bigint; refunded: bigint }[]>`
      SELECT to_char(p."createdAt" AT TIME ZONE 'Asia/Ho_Chi_Minh', ${fmt}) AS period,
             COALESCE(SUM(CASE WHEN p."amountVnd" > 0 THEN p."amountVnd" END), 0)::bigint AS gross,
             COALESCE(SUM(CASE WHEN p."amountVnd" < 0 THEN p."amountVnd" END), 0)::bigint AS refunds,
             COUNT(*) FILTER (WHERE p."amountVnd" >= 0)::bigint AS paid,
             COUNT(*) FILTER (WHERE p."amountVnd" < 0)::bigint AS refunded
      FROM "Payment" p WHERE p."createdAt" >= ${r.start} AND p."createdAt" < ${r.end}
      GROUP BY 1 ORDER BY 1`;
    const out = rows.map((x) => ({ period: x.period, grossVnd: x.gross, refundsVnd: -x.refunds, netVnd: x.gross + x.refunds, orders: Number(x.paid), refunds: Number(x.refunded) }));
    const total = out.reduce((a, x) => ({ grossVnd: a.grossVnd + x.grossVnd, refundsVnd: a.refundsVnd + x.refundsVnd, netVnd: a.netVnd + x.netVnd, orders: a.orders + x.orders, refunds: a.refunds + x.refunds }),
      { grossVnd: 0n, refundsVnd: 0n, netVnd: 0n, orders: 0, refunds: 0 });
    const byMethod = await this.prisma.$queryRaw<{ method: string; net: bigint }[]>`
      SELECT p.method::text AS method, COALESCE(SUM(p."amountVnd"), 0)::bigint AS net
      FROM "Payment" p WHERE p."createdAt" >= ${r.start} AND p."createdAt" < ${r.end} GROUP BY 1 ORDER BY 1`;
    return { from: r.from, to: r.to, groupBy, rows: out, total, byMethod: byMethod.map((m) => ({ method: m.method, netVnd: m.net })) };
  }

  async courses(from?: string, to?: string) {
    const r = vnRange(from, to);
    const money = await this.prisma.$queryRaw<{ courseId: string; sold: bigint; gross: bigint; refunded: bigint; refundedUnits: bigint }[]>`
      SELECT i."courseId",
             COUNT(*) FILTER (WHERE p."amountVnd" > 0)::bigint AS sold,
             COALESCE(SUM(i."netVnd") FILTER (WHERE p."amountVnd" > 0), 0)::bigint AS gross,
             -COALESCE(SUM(i."netVnd") FILTER (WHERE p."amountVnd" < 0), 0)::bigint AS refunded, -- âm, như Payment
             COUNT(*) FILTER (WHERE p."amountVnd" < 0)::bigint AS "refundedUnits"
      FROM "Payment" p JOIN "OrderItem" i ON i."orderId" = p."orderId"
      WHERE p."createdAt" >= ${r.start} AND p."createdAt" < ${r.end} AND p."amountVnd" <> 0
      GROUP BY 1`;
    // Học viên: người có quyền học còn hiệu lực; hoàn thành: có chứng chỉ chưa thu hồi (tính trên toàn bộ, không theo kỳ)
    const learners = await this.prisma.$queryRaw<{ courseId: string; n: bigint }[]>`
      SELECT "courseId", COUNT(DISTINCT "userId")::bigint AS n FROM "Enrollment"
      WHERE "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > now()) GROUP BY 1`;
    const done = await this.prisma.$queryRaw<{ courseId: string; n: bigint }[]>`
      SELECT "courseId", COUNT(*)::bigint AS n FROM "Certificate" WHERE "revokedAt" IS NULL GROUP BY 1`;
    const newEnr = await this.prisma.$queryRaw<{ courseId: string; n: bigint }[]>`
      SELECT "courseId", COUNT(DISTINCT "userId")::bigint AS n FROM "Enrollment" WHERE "createdAt" >= ${r.start} AND "createdAt" < ${r.end} GROUP BY 1`;
    const cs = await this.prisma.course.findMany({ select: { id: true, slug: true, title: true, accessMode: true, priceVnd: true }, orderBy: { title: 'asc' } });
    const n = (arr: { courseId: string; n: bigint }[], id: string) => Number(arr.find((x) => x.courseId === id)?.n ?? 0n);
    const rows = cs.map((c) => {
      const m = money.find((x) => x.courseId === c.id);
      const enrolled = n(learners, c.id), completed = n(done, c.id);
      return {
        slug: c.slug, title: c.title, accessMode: c.accessMode, priceVnd: c.priceVnd,
        sold: Number(m?.sold ?? 0n), refundedUnits: Number(m?.refundedUnits ?? 0n),
        grossVnd: m?.gross ?? 0n, refundsVnd: -(m?.refunded ?? 0n), netVnd: (m?.gross ?? 0n) + (m?.refunded ?? 0n),
        newLearners: n(newEnr, c.id), learners: enrolled, completed, completionRate: enrolled ? Math.round((completed / enrolled) * 1000) / 10 : null,
      };
    }).sort((a, b) => (b.netVnd > a.netVnd ? 1 : b.netVnd < a.netVnd ? -1 : a.title.localeCompare(b.title)));
    return { from: r.from, to: r.to, rows };
  }

  /** Tệp Excel ba trang: theo ngày, theo khóa, từng dòng đơn đã thanh toán hay hoàn trong kỳ. */
  async xlsx(from?: string, to?: string): Promise<{ name: string; buf: Buffer }> {
    const rev = await this.revenue(from, to, 'day');
    const crs = await this.courses(from, to);
    const r = vnRange(from, to);
    const lines = await this.prisma.$queryRaw<any[]>`
      SELECT o.code, to_char(p."createdAt" AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS at, p.method::text AS method,
             CASE WHEN p."amountVnd" < 0 THEN 'Hoàn tiền' ELSE 'Thanh toán' END AS kind,
             i."titleSnapshot" AS title, i."listPriceVnd" AS list, i."priceVnd" AS price, i."discountVnd" AS discount,
             (CASE WHEN p."amountVnd" < 0 THEN -i."netVnd" ELSE i."netVnd" END) AS net, o."couponCode" AS coupon, b.title AS bundle
      FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" JOIN "OrderItem" i ON i."orderId" = o.id LEFT JOIN "Bundle" b ON b.id = o."bundleId"
      WHERE p."createdAt" >= ${r.start} AND p."createdAt" < ${r.end} AND p."amountVnd" <> 0
      ORDER BY p."createdAt", o.code`;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'LMS';
    const money = '#,##0';
    const sheet = (name: string, cols: { header: string; key: string; width: number; money?: boolean }[], rows: any[]) => {
      const ws = wb.addWorksheet(name);
      ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.money ? { numFmt: money } : {} }));
      ws.getRow(1).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      for (const row of rows) ws.addRow(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])));
      return ws;
    };
    const d = sheet('Theo ngày', [
      { header: 'Ngày', key: 'period', width: 12 }, { header: 'Tiền vào', key: 'grossVnd', width: 16, money: true },
      { header: 'Hoàn tiền', key: 'refundsVnd', width: 16, money: true }, { header: 'Thực thu', key: 'netVnd', width: 16, money: true },
      { header: 'Số đơn trả', key: 'orders', width: 11 }, { header: 'Số đơn hoàn', key: 'refunds', width: 12 },
    ], rev.rows);
    const t = d.addRow({ period: 'Tổng', grossVnd: Number(rev.total.grossVnd), refundsVnd: Number(rev.total.refundsVnd), netVnd: Number(rev.total.netVnd), orders: rev.total.orders, refunds: rev.total.refunds });
    t.font = { bold: true };
    sheet('Theo khóa', [
      { header: 'Khóa học', key: 'title', width: 40 }, { header: 'Số lượt bán', key: 'sold', width: 12 }, { header: 'Tiền vào', key: 'grossVnd', width: 16, money: true },
      { header: 'Hoàn tiền', key: 'refundsVnd', width: 16, money: true }, { header: 'Thực thu', key: 'netVnd', width: 16, money: true },
      { header: 'Học viên mới trong kỳ', key: 'newLearners', width: 20 }, { header: 'Đang học', key: 'learners', width: 10 },
      { header: 'Hoàn thành', key: 'completed', width: 11 }, { header: 'Tỉ lệ hoàn thành (%)', key: 'completionRate', width: 19 },
    ], crs.rows);
    sheet('Dòng đơn', [
      { header: 'Mã đơn', key: 'code', width: 18 }, { header: 'Thời điểm', key: 'at', width: 17 }, { header: 'Loại', key: 'kind', width: 11 },
      { header: 'Cách trả', key: 'method', width: 15 }, { header: 'Khóa học', key: 'title', width: 38 }, { header: 'Combo', key: 'bundle', width: 24 },
      { header: 'Giá niêm yết', key: 'list', width: 14, money: true }, { header: 'Giá bán', key: 'price', width: 14, money: true },
      { header: 'Giảm giá', key: 'discount', width: 12, money: true }, { header: 'Mã giảm giá', key: 'coupon', width: 12 }, { header: 'Thực thu', key: 'net', width: 14, money: true },
    ], lines);
    return { name: `doanh-thu-${r.from}-den-${r.to}.xlsx`, buf: Buffer.from(await wb.xlsx.writeBuffer()) };
  }
}
