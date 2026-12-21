import { randomInt } from 'node:crypto';

export interface InvoiceInput { orderCode: string; buyerName: string; buyerEmail: string; buyerTaxCode?: string | null; buyerCompany?: string | null;
  items: { name: string; amountVnd: bigint }[]; totalVnd: bigint }
export interface InvoiceResult { number: string; lookupCode: string }
export interface InvoiceProvider { readonly name: string; issue(i: InvoiceInput): Promise<InvoiceResult> }

/**
 * Nhà cung cấp mô phỏng cho demo. Khi có hợp đồng với VNPT Invoice, Viettel S-Invoice hoặc MISA meInvoice,
 * viết một lớp mới cùng giao diện InvoiceProvider và đặt INVOICE_PROVIDER.
 */
export class MockInvoiceProvider implements InvoiceProvider {
  readonly name = 'mock';
  private seq = 0;
  async issue(): Promise<InvoiceResult> {
    const n = `${Date.now() % 1_000_000}${++this.seq}`.padStart(7, '0').slice(-7);
    return { number: `1C26TLM-${n}`, lookupCode: Array.from({ length: 10 }, () => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(34)]).join('') };
  }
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
