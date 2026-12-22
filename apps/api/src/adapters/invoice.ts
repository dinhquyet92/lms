import { randomInt } from 'node:crypto';
import { invoiceVatRate } from '../common/config.js';

/** Một dòng hàng trên hóa đơn. Dòng chiết khấu có số tiền âm. Số tiền đã gồm thuế (giá bán cho khách). */
export interface InvoiceLine { name: string; amountVnd: bigint; kind: 'item' | 'discount' }
export interface InvoiceInput {
  orderCode: string; buyerName: string; buyerEmail: string; buyerTaxCode?: string | null; buyerCompany?: string | null;
  lines: InvoiceLine[]; totalVnd: bigint; vatRate: string; amountBeforeVatVnd: bigint; vatVnd: bigint;
}
export interface InvoiceResult { number: string; lookupCode: string }
export interface InvoiceProvider {
  readonly name: string;
  issue(i: InvoiceInput, db: any): Promise<InvoiceResult>;
  /**
   * Hoàn tiền: xử lý hóa đơn đã xuất. Nhà cung cấp thật quyết định hủy hay lập hóa đơn điều chỉnh
   * theo Nghị định 70/2025 và thỏa thuận với người mua; lớp này chỉ chuyển yêu cầu và lưu kết quả.
   */
  cancel(i: { number: string; orderCode: string; reason: string }, db: any): Promise<void>;
}

/**
 * Tách tiền thuế từ tổng đã gồm thuế. KCT (không chịu thuế) và 0%: không có tiền thuế.
 * Làm tròn tới đồng; tiền thuế là phần còn lại để cộng lại đúng tổng.
 */
export function splitVat(totalVnd: bigint, rate: string): { amountBeforeVatVnd: bigint; vatVnd: bigint } {
  const r = rate === 'KCT' ? 0n : BigInt(rate);
  if (r === 0n) return { amountBeforeVatVnd: totalVnd, vatVnd: 0n };
  const before = (totalVnd * 100n * 2n + (100n + r)) / ((100n + r) * 2n); // làm tròn nửa lên
  return { amountBeforeVatVnd: before, vatVnd: totalVnd - before };
}

/** Dòng hàng theo giá niêm yết, cộng một dòng chiết khấu thương mại nếu đơn dùng mã giảm giá. */
export function invoiceLines(items: { titleSnapshot: string; priceVnd: bigint }[], discountVnd: bigint, couponCode: string | null): InvoiceLine[] {
  const lines: InvoiceLine[] = items.map((i) => ({ name: i.titleSnapshot, amountVnd: i.priceVnd, kind: 'item' }));
  if (discountVnd > 0n) lines.push({ name: `Chiết khấu thương mại${couponCode ? ` (mã ${couponCode})` : ''}`, amountVnd: -discountVnd, kind: 'discount' });
  return lines;
}

export const buildInvoiceInput = (o: {
  code: string; buyerCompany: string | null; buyerTaxCode: string | null; totalVnd: bigint; discountVnd: bigint; couponCode: string | null;
  user: { fullName: string; email: string }; items: { titleSnapshot: string; priceVnd: bigint }[];
}): InvoiceInput => {
  const vatRate = invoiceVatRate();
  return {
    orderCode: o.code, buyerName: o.buyerCompany || o.user.fullName, buyerEmail: o.user.email, buyerTaxCode: o.buyerTaxCode, buyerCompany: o.buyerCompany,
    lines: invoiceLines(o.items, o.discountVnd, o.couponCode), totalVnd: o.totalVnd, vatRate, ...splitVat(o.totalVnd, vatRate),
  };
};

/**
 * Nhà cung cấp mô phỏng cho demo. Khi có hợp đồng với VNPT Invoice, Viettel S-Invoice hoặc MISA meInvoice,
 * viết một lớp mới cùng giao diện InvoiceProvider và đặt INVOICE_PROVIDER.
 * Số hóa đơn lấy từ dãy số trong PostgreSQL nên không trùng giữa các lần khởi động.
 */
export class MockInvoiceProvider implements InvoiceProvider {
  readonly name = 'mock';
  async issue(_: InvoiceInput, db: any): Promise<InvoiceResult> {
    const [{ n }] = await db.$queryRaw`SELECT nextval('"InvoiceNumberSeq"')::text AS n`;
    return { number: `1C26TLM-${String(n).padStart(8, '0')}`, lookupCode: Array.from({ length: 10 }, () => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(34)]).join('') };
  }
  async cancel() { /* mô phỏng: không có hệ thống bên ngoài để báo */ }
}

let inst: InvoiceProvider | null = null;
/** INVOICE_PROVIDER=none: hệ thống không tự xuất hóa đơn, kế toán xuất ngoài (chưa có hợp đồng với nhà cung cấp). */
export const invoicesDisabled = () => process.env.INVOICE_PROVIDER === 'none';

export function invoiceProvider(): InvoiceProvider {
  const name = process.env.INVOICE_PROVIDER ?? 'mock';
  if (name !== 'mock') throw new Error(`Chưa cấu hình nhà cung cấp hóa đơn "${name}"`);
  return (inst ??= new MockInvoiceProvider());
}
/** Thời điểm xuất hóa đơn là cấu hình (NĐ 70/2025: dịch vụ lập hóa đơn khi hoàn thành). payment | completion */
export const invoiceIssueAt = () => (process.env.INVOICE_ISSUE_AT === 'completion' ? 'completion' : 'payment');
