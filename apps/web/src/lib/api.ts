'use client';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Gọi API qua /api (cùng nguồn). Mọi yêu cầu ghi gửi kèm header chống CSRF. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = opts.method ?? (opts.body || opts.form ? 'POST' : 'GET');
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['x-lms-csrf'] = '1';
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`/api${path}`, {
    method, headers, credentials: 'same-origin',
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? `Lỗi ${r.status}`;
    throw new ApiError(r.status, r.status === 429 ? 'Bạn thử quá nhiều lần, hãy đợi một phút' : msg);
  }
  return data as T;
}

export const vnd = (n: number) => new Intl.NumberFormat('vi-VN').format(n) + ' ₫';
export const date = (s: string | Date | null | undefined) =>
  s ? new Date(s).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '';
export const dateTime = (s: string | Date | null | undefined) =>
  s ? new Date(s).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';

export const MODE_LABEL: Record<string, string> = { FREE: 'Miễn phí', PAID: 'Trả phí', PRIVATE: 'Riêng tư' };
export const SOURCE_LABEL: Record<string, string> = {
  FREE: 'Tự đăng ký', PURCHASE: 'Đã mua', PROJECT: 'Theo dự án', ACTIVATION_CODE: 'Mã kích hoạt', MANUAL: 'Được cấp',
};
export const METHOD_LABEL: Record<string, string> = { VNPAY: 'VNPay', BANK_TRANSFER: 'Chuyển khoản', FREE_COUPON: 'Mã 100%' };
export const ORDER_STATUS: Record<string, string> = { PENDING: 'Chờ thanh toán', PAID: 'Đã thanh toán', CANCELLED: 'Đã hủy' };
export const ROLE_LABEL: Record<string, string> = {
  LEARNER: 'Người học', INSTRUCTOR: 'Giảng viên', ADMIN: 'Quản trị', ACCOUNTANT: 'Kế toán', ORG_MANAGER: 'Quản lý đơn vị',
};

export function getQuery(name: string): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(name);
}
