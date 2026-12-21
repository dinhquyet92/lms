import { createHash } from 'node:crypto';

/**
 * Cấu hình bí mật và chế độ chạy.
 * - Máy lập trình (NODE_ENV khác production): thiếu bí mật thì dùng giá trị thử, chỉ để chạy trên máy.
 * - Chạy thật (NODE_ENV=production): thiếu bí mật, bí mật quá ngắn hoặc còn là giá trị mẫu thì dừng ngay lúc khởi động.
 */
export const isProduction = () => process.env.NODE_ENV === 'production';

/** DEMO_MODE=on: bật cổng VNPay giả lập và nút đăng nhập tài khoản mẫu. Mặc định tắt. */
export const demoMode = () => process.env.DEMO_MODE === 'on';

const SAMPLE_VALUES = new Set([
  'dev-only', 'doi-chuoi-nay-khi-chay-that', 'demo-secret-change-me-0123456789abcdef', 'change-me', 'changeme',
]);

function readSecret(name: string, minLength: number): string | null {
  const v = process.env[name]?.trim();
  if (!v || SAMPLE_VALUES.has(v) || v.length < minLength) return null;
  return v;
}

function devValue(name: string) {
  return `dev-only-${name}`;
}

/** Khóa bí mật VNPay (VNPay cấp). */
export const vnpayHashSecret = () => readSecret('VNPAY_HASH_SECRET', 16) ?? (isProduction() ? fail('VNPAY_HASH_SECRET') : devValue('vnpay'));
/** Khóa ký URL video. */
export const mediaSigningSecret = () => readSecret('MEDIA_SIGNING_SECRET', 32) ?? (isProduction() ? fail('MEDIA_SIGNING_SECRET') : devValue('media-signing'));

let masterKey: Buffer | null = null;
/** Khóa chủ 32 byte (64 ký tự hex hoặc base64) dùng để mã hóa khóa giải mã của từng video. */
export function mediaMasterKey(): Buffer {
  if (masterKey) return masterKey;
  const v = process.env.MEDIA_MASTER_KEY?.trim();
  let key: Buffer | null = null;
  if (v && /^[0-9a-fA-F]{64}$/.test(v)) key = Buffer.from(v, 'hex');
  else if (v) {
    const b = Buffer.from(v, 'base64');
    if (b.length === 32) key = b;
  }
  if (!key) {
    if (isProduction()) fail('MEDIA_MASTER_KEY', 'cần 32 byte, ví dụ tạo bằng: openssl rand -hex 32');
    key = createHash('sha256').update(devValue('media-master')).digest();
  }
  return (masterKey = key);
}

export type VnpayMode = 'mock' | 'sandbox' | 'production';
export function vnpayMode(): VnpayMode {
  const m = process.env.VNPAY_MODE;
  if (m === 'mock' || m === 'sandbox' || m === 'production') return m;
  return isProduction() ? fail('VNPAY_MODE', 'đặt sandbox hoặc production (mock chỉ dùng khi DEMO_MODE=on)') : 'mock';
}
/** Cổng giả lập chỉ được bật ở máy lập trình, hoặc khi chạy thật có DEMO_MODE=on. */
export const mockPaymentsAllowed = () => vnpayMode() === 'mock' && (!isProduction() || demoMode());

function fail(name: string, hint = 'đặt một chuỗi ngẫu nhiên đủ dài, ví dụ: openssl rand -hex 32'): never {
  throw new Error(`Cấu hình thiếu hoặc không an toàn: ${name} (${hint})`);
}

/** Gọi lúc khởi động API và worker: dừng ngay nếu cấu hình chạy thật chưa an toàn, thay vì lỗi lúc có người dùng. */
export function assertRuntimeConfig() {
  if (!isProduction()) return;
  const problems: string[] = [];
  for (const check of [vnpayHashSecret, mediaSigningSecret, mediaMasterKey, vnpayMode]) {
    try { check(); } catch (e: any) { problems.push(e.message); }
  }
  if (process.env.VNPAY_MODE === 'mock' && !demoMode()) problems.push('VNPAY_MODE=mock chỉ được dùng khi DEMO_MODE=on');
  if (!process.env.WEB_ORIGIN?.startsWith('https://') && !demoMode()) problems.push('WEB_ORIGIN phải là địa chỉ https:// của trang học viên');
  if (!demoMode()) {
    // Gói SCORM, cmi5 chạy mã của bên thứ ba: phải ở miền khác trang học để không đọc được cookie phiên.
    const content = process.env.CONTENT_ORIGIN ?? '';
    let sameHost = true;
    try { sameHost = new URL(content).hostname === new URL(process.env.WEB_ORIGIN ?? '').hostname; } catch { /* để kiểm tra bên dưới báo */ }
    if (!content.startsWith('https://')) problems.push('CONTENT_ORIGIN phải là địa chỉ https:// của miền phục vụ nội dung gói (SCORM, cmi5)');
    else if (sameHost) problems.push('CONTENT_ORIGIN phải là tên miền khác WEB_ORIGIN (ví dụ https://noidung.tenmien.vn)');
  }
  if (problems.length) throw new Error(`Không khởi động được:\n- ${problems.join('\n- ')}`);
}
