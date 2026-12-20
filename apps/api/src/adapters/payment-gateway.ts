import { createHmac, randomBytes } from 'node:crypto';
import { vnpayHashSecret, vnpayMode } from '../common/config.js';
import * as vnpay from '../modules/commerce/vnpay.js';

export interface GatewayTxn { found: boolean; success: boolean; amountVnd: bigint; transactionNo?: string; raw?: unknown }

/**
 * Cổng thanh toán đứng sau một giao diện chung, để thêm MoMo, VNPT Pay sau này
 * mà không sửa phần đơn hàng.
 */
export interface PaymentGateway {
  readonly name: string;
  readonly mode: 'mock' | 'sandbox' | 'production';
  buildPayUrl(i: { txnRef: string; amountVnd: bigint; orderInfo: string; returnUrl: string; ipAddr: string }): string;
  verifyCallback(query: Record<string, string>): boolean;
  /** Tra cứu một giao dịch ở phía cổng (dùng cho đối soát). */
  query(txnRef: string, createdAt: Date, db: any): Promise<GatewayTxn>;
}

export class VnpayGateway implements PaymentGateway {
  readonly name = 'VNPAY';
  get mode() { return vnpayMode(); }
  private tmn = process.env.VNPAY_TMN_CODE ?? 'DEMO0001';
  private get secret() { return vnpayHashSecret(); }
  private payUrl = process.env.VNPAY_PAY_URL ?? 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
  private apiUrl = process.env.VNPAY_API_URL ?? 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
  private web = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

  buildPayUrl(i: { txnRef: string; amountVnd: bigint; orderInfo: string; returnUrl: string; ipAddr: string }) {
    return vnpay.buildPaymentUrl({
      payUrl: this.mode === 'mock' ? `${this.web}/mock-vnpay` : this.payUrl,
      tmnCode: this.tmn, secret: this.secret, ...i,
    });
  }

  verifyCallback(q: Record<string, string>) {
    return vnpay.verify(q, this.secret);
  }

  async query(txnRef: string, createdAt: Date, db: any): Promise<GatewayTxn> {
    if (this.mode === 'mock') {
      const t = await db.mockGatewayTxn.findUnique({ where: { txnRef } });
      return t ? { found: true, success: t.status === '00', amountVnd: t.amountVnd, transactionNo: t.transactionNo } : { found: false, success: false, amountVnd: 0n };
    }
    // API querydr của VNPay: checksum HMAC-SHA512 trên các trường nối bằng "|"
    const body = {
      vnp_RequestId: randomBytes(8).toString('hex'), vnp_Version: '2.1.0', vnp_Command: 'querydr', vnp_TmnCode: this.tmn,
      vnp_TxnRef: txnRef, vnp_OrderInfo: `Doi soat ${txnRef}`, vnp_TransactionDate: vnpay.vnTime(createdAt),
      vnp_CreateDate: vnpay.vnTime(new Date()), vnp_IpAddr: '127.0.0.1',
    };
    const data = [body.vnp_RequestId, body.vnp_Version, body.vnp_Command, body.vnp_TmnCode, body.vnp_TxnRef,
      body.vnp_TransactionDate, body.vnp_CreateDate, body.vnp_IpAddr, body.vnp_OrderInfo].join('|');
    const vnp_SecureHash = createHmac('sha512', this.secret).update(data).digest('hex');
    const r: any = await fetch(this.apiUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, vnp_SecureHash }) }).then((x) => x.json());
    if (r.vnp_ResponseCode === '91') return { found: false, success: false, amountVnd: 0n, raw: r };
    return { found: r.vnp_ResponseCode === '00', success: r.vnp_TransactionStatus === '00', amountVnd: BigInt(r.vnp_Amount ?? 0) / 100n, transactionNo: r.vnp_TransactionNo, raw: r };
  }
}

let inst: PaymentGateway | null = null;
export const vnpayGateway = (): PaymentGateway => (inst ??= new VnpayGateway());
