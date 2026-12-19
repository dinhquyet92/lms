import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Ký và kiểm tra tham số VNPay (API thanh toán 2.1.0).
 * - Sắp xếp tham số theo khóa, mã hóa giá trị kiểu application/x-www-form-urlencoded (dấu cách thành +)
 * - vnp_SecureHash = HMAC-SHA512(chuỗi đã sắp xếp, vnp_HashSecret), dạng hex
 * - vnp_Amount = số tiền VND × 100
 */
export function encodeParams(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k]).replace(/%20/g, '+')}`)
    .join('&');
}

export function sign(params: Record<string, string>, secret: string): string {
  return createHmac('sha512', secret).update(Buffer.from(encodeParams(params), 'utf-8')).digest('hex');
}

/** Bỏ vnp_SecureHash, vnp_SecureHashType và tham số rỗng trước khi ký lại để so sánh. */
export function verify(query: Record<string, string>, secret: string): boolean {
  const { vnp_SecureHash, vnp_SecureHashType: _t, ...rest } = query;
  if (!vnp_SecureHash) return false;
  const vnpOnly: Record<string, string> = {};
  for (const [k, v] of Object.entries(rest)) if (k.startsWith('vnp_') && v !== '' && v != null) vnpOnly[k] = String(v);
  const want = sign(vnpOnly, secret);
  const a = Buffer.from(want, 'hex');
  const b = Buffer.from(String(vnp_SecureHash).toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** yyyyMMddHHmmss theo giờ Việt Nam (GMT+7), như VNPay yêu cầu. */
export function vnTime(d: Date): string {
  const t = new Date(d.getTime() + 7 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}`;
}

export interface PayUrlInput {
  payUrl: string;
  tmnCode: string;
  secret: string;
  txnRef: string;
  amountVnd: bigint;
  orderInfo: string;
  returnUrl: string;
  ipAddr: string;
  now?: Date;
}

export function buildPaymentUrl(i: PayUrlInput): string {
  const now = i.now ?? new Date();
  const params: Record<string, string> = {
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: i.tmnCode,
    vnp_Amount: (i.amountVnd * 100n).toString(),
    vnp_CurrCode: 'VND',
    vnp_TxnRef: i.txnRef,
    vnp_OrderInfo: i.orderInfo,
    vnp_OrderType: 'other',
    vnp_Locale: 'vn',
    vnp_ReturnUrl: i.returnUrl,
    vnp_IpAddr: i.ipAddr,
    vnp_CreateDate: vnTime(now),
    vnp_ExpireDate: vnTime(new Date(now.getTime() + 15 * 60_000)),
  };
  const hash = sign(params, i.secret);
  return `${i.payUrl}?${encodeParams(params)}&vnp_SecureHash=${hash}`;
}
