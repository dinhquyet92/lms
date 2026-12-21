export const vnd = (n: number | bigint) => new Intl.NumberFormat('vi-VN').format(Number(n)) + ' ₫';
const TZ = { timeZone: 'Asia/Ho_Chi_Minh' } as const;
export const date = (s?: string | Date | null) => (s ? new Date(s).toLocaleDateString('vi-VN', TZ) : '');
export const dateTime = (s?: string | Date | null) =>
  s ? new Date(s).toLocaleString('vi-VN', { ...TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
export const duration = (min: number) => (min < 60 ? `${min} phút` : `${Math.floor(min / 60)} giờ${min % 60 ? ` ${min % 60} phút` : ''}`);
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const initials = (name: string) => name.trim().split(/\s+/).slice(-2).map((w) => w[0]).join('').toUpperCase();
export const relTime = (s?: string | Date | null) => {
  if (!s) return '';
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return 'vừa xong';
  if (d < 3600) return `${Math.floor(d / 60)} phút trước`;
  if (d < 86400) return `${Math.floor(d / 3600)} giờ trước`;
  if (d < 30 * 86400) return `${Math.floor(d / 86400)} ngày trước`;
  return date(s);
};
export const MODE_LABEL: Record<string, string> = { FREE: 'Miễn phí', PAID: 'Trả phí', PRIVATE: 'Riêng tư' };
export const SOURCE_LABEL: Record<string, string> = { FREE: 'Tự đăng ký', PURCHASE: 'Đã mua', PROJECT: 'Doanh nghiệp cấp', ACTIVATION_CODE: 'Mã kích hoạt', MANUAL: 'Được cấp', LTI: 'Qua lớp học LTI' };
export const METHOD_LABEL: Record<string, string> = { VNPAY: 'VNPay', BANK_TRANSFER: 'Chuyển khoản', FREE_COUPON: 'Mã ưu đãi 100%' };
export const ORDER_STATUS: Record<string, [string, string]> = {
  PENDING: ['Chờ thanh toán', 'warn'], PAID: ['Đã thanh toán', 'ok'], CANCELLED: ['Đã hủy', 'bad'], EXPIRED: ['Hết hạn', ''], REFUNDED: ['Đã hoàn tiền', 'bad'],
};
export const ROLE_LABEL: Record<string, string> = { LEARNER: 'Người học', INSTRUCTOR: 'Giảng viên', ADMIN: 'Quản trị', ACCOUNTANT: 'Kế toán', ORG_MANAGER: 'Quản lý đơn vị' };
