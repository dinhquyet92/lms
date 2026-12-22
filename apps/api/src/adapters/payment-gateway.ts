import { randomBytes } from 'node:crypto';
import { vnpayHashSecret, vnpayMode } from '../common/config.js';
import * as vnpay from '../modules/commerce/vnpay.js';

export interface GatewayTxn { found: boolean; success: boolean; amountVnd: bigint; transactionNo?: string; raw?: unknown }
/** Cổng trả lỗi hay không trả lời: không kết luận được giao dịch có hay không. */
export class GatewayError extends Error {}

/** Mã phản hồi querydr của VNPay (tài liệu merchant_webapi). */
const QUERYDR_ERR: Record<string, string> = {
  '02': 'mã website (TMN) không hợp lệ', '03': 'dữ liệu gửi sang sai định dạng', '91': 'không tìm thấy giao dịch',
  '94': 'yêu cầu bị trùng trong thời gian giới hạn', '97': 'chữ ký yêu cầu không hợp lệ', '99': 'lỗi khác phía VNPay',
};

/**
 * Cổng thanh toán đứng sau một giao diện chung, để thêm MoMo, VNPT Pay sau này
 * mà không sửa phần đơn hàng.
 */
export interface PaymentGateway {
  readonly name: string;
  readonly mode: 'mock' | 'sandbox' | 'production';
  buildPayUrl(i: { txnRef: string; amountVnd: bigint; orderInfo: string; returnUrl: string; ipAddr: string; now?: Date }): string;
  verifyCallback(query: Record<string, string>): boolean;
  /** Tra cứu một giao dịch ở phía cổng (dùng cho đối soát). createDate: vnp_CreateDate đã gửi lúc tạo URL thanh toán. */
  query(txnRef: string, createDate: string, db: any): Promise<GatewayTxn>;
}

export class VnpayGateway implements PaymentGateway {
  readonly name = 'VNPAY';
  get mode() { return vnpayMode(); }
  private tmn = process.env.VNPAY_TMN_CODE ?? 'DEMO0001';
  private get secret() { return vnpayHashSecret(); }
  private payUrl = process.env.VNPAY_PAY_URL ?? 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
  private apiUrl = process.env.VNPAY_API_URL ?? 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
  private web = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

  buildPayUrl(i: { txnRef: string; amountVnd: bigint; orderInfo: string; returnUrl: string; ipAddr: string; now?: Date }) {
    return vnpay.buildPaymentUrl({
      payUrl: this.mode === 'mock' ? `${this.web}/mock-vnpay` : this.payUrl,
      tmnCode: this.tmn, secret: this.secret, ...i,
    });
  }

  verifyCallback(q: Record<string, string>) {
    return vnpay.verify(q, this.secret);
  }

  async query(txnRef: string, createDate: string, db: any): Promise<GatewayTxn> {
    if (this.mode === 'mock') {
      const t = await db.mockGatewayTxn.findUnique({ where: { txnRef } });
      return t ? { found: true, success: t.status === '00', amountVnd: t.amountVnd, transactionNo: t.transactionNo } : { found: false, success: false, amountVnd: 0n };
    }
    // API querydr: vnp_TransactionDate là vnp_CreateDate của lệnh thanh toán; chữ ký HMAC-SHA512 trên các trường nối bằng "|"
    const body: Record<string, string> = {
      vnp_RequestId: randomBytes(8).toString('hex'), vnp_Version: '2.1.0', vnp_Command: 'querydr', vnp_TmnCode: this.tmn,
      vnp_TxnRef: txnRef, vnp_OrderInfo: `Doi soat ${txnRef}`, vnp_TransactionDate: createDate,
      vnp_CreateDate: vnpay.vnTime(new Date()), vnp_IpAddr: '127.0.0.1',
    };
    let r: any;
    try {
      const res = await fetch(this.apiUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ ...body, vnp_SecureHash: vnpay.signQueryRequest(body, this.secret) }),
      });
      if (!res.ok) throw new GatewayError(`VNPay trả HTTP ${res.status}`);
      r = await res.json();
    } catch (e: any) {
      throw e instanceof GatewayError ? e : new GatewayError(`Không kết nối được VNPay: ${e?.name === 'TimeoutError' ? 'quá 15 giây không trả lời' : e?.message}`);
    }
    if (!vnpay.verifyQueryResponse(r, this.secret)) throw new GatewayError('Phản hồi tra cứu VNPay sai chữ ký, không dùng được');
    if (r.vnp_ResponseCode === '91') return { found: false, success: false, amountVnd: 0n, raw: r };
    if (r.vnp_ResponseCode !== '00') throw new GatewayError(`VNPay trả mã ${r.vnp_ResponseCode}: ${QUERYDR_ERR[r.vnp_ResponseCode] ?? r.vnp_Message ?? 'không rõ'}`);
    if (r.vnp_TxnRef !== txnRef || r.vnp_TmnCode !== this.tmn) throw new GatewayError('Phản hồi tra cứu VNPay không khớp mã đơn');
    return { found: true, success: r.vnp_TransactionStatus === '00', amountVnd: BigInt(r.vnp_Amount ?? 0) / 100n, transactionNo: r.vnp_TransactionNo, raw: r };
  }
}

let inst: PaymentGateway | null = null;
export const vnpayGateway = (): PaymentGateway => (inst ??= new VnpayGateway());
