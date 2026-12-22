import { createHash } from 'node:crypto';
import { oidcConfigProblems } from '../modules/identity/oidc.js';

/**
 * Cấu hình bí mật và chế độ chạy.
 * - Máy lập trình (NODE_ENV khác production): thiếu bí mật thì dùng giá trị thử, chỉ để chạy trên máy.
 * - Chạy thật (NODE_ENV=production): thiếu bí mật, bí mật quá ngắn hoặc còn là giá trị mẫu thì dừng ngay lúc khởi động.
 */
export const isProduction = () => process.env.NODE_ENV === 'production';

/** DEMO_MODE=on: bật cổng VNPay giả lập và nút đăng nhập tài khoản mẫu. Mặc định tắt. */
export const demoMode = () => process.env.DEMO_MODE === 'on';

/**
 * Xác thực hai lớp cho nhân viên (mọi vai trò trừ học viên) khi vào back-office:
 * required = phải bật TOTP mới dùng được API /admin; optional = ai đã bật thì phải nhập mã.
 * Mặc định required khi chạy thật (trừ máy demo), optional trên máy lập trình.
 */
export function staffMfaMode(): 'required' | 'optional' {
  const v = process.env.STAFF_MFA;
  if (v === 'required' || v === 'optional') return v;
  return isProduction() && !demoMode() ? 'required' : 'optional';
}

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

/**
 * Môi trường triển khai, bắt buộc khi NODE_ENV=production:
 * - demo: máy demo, được bật DEMO_MODE (cổng VNPay giả lập, tài khoản mẫu), không có người học thật.
 * - staging: thử với VNPay sandbox, chưa nhận tiền thật; không được bật DEMO_MODE.
 * - production: nhận người học và tiền thật; mọi thứ giả lập đều bị từ chối.
 */
export type DeployEnv = 'demo' | 'staging' | 'production';
export function deployEnv(): DeployEnv | null {
  const v = process.env.DEPLOY_ENV;
  return v === 'demo' || v === 'staging' || v === 'production' ? v : null;
}

/** Danh sách lỗi cấu hình khi chạy thật (NODE_ENV=production). Tách riêng để kiểm thử. */
export function runtimeConfigProblems(): string[] {
  if (!isProduction()) return [];
  const problems: string[] = [];
  for (const check of [vnpayHashSecret, mediaSigningSecret, mediaMasterKey, vnpayMode]) {
    try { check(); } catch (e: any) { problems.push(e.message); }
  }
  const env = deployEnv();
  if (!env) problems.push('DEPLOY_ENV phải là demo, staging hoặc production');
  if (demoMode() && env !== 'demo') problems.push('DEMO_MODE=on chỉ được dùng khi DEPLOY_ENV=demo');
  if (process.env.VNPAY_MODE === 'mock' && !(demoMode() && env === 'demo')) problems.push('VNPAY_MODE=mock chỉ được dùng khi DEPLOY_ENV=demo và DEMO_MODE=on');
  if (env === 'production') {
    if (process.env.VNPAY_MODE !== 'production') problems.push('DEPLOY_ENV=production cần VNPAY_MODE=production (sandbox để thử, không nhận tiền thật)');
    for (const k of ['VNPAY_PAY_URL', 'VNPAY_API_URL']) {
      const u = process.env[k] ?? '';
      if (!u.startsWith('https://') || /sandbox/i.test(u)) problems.push(`${k} phải là địa chỉ https:// của cổng VNPay thật do VNPay cấp`);
    }
    if ((process.env.INVOICE_PROVIDER ?? 'mock') === 'mock') problems.push('INVOICE_PROVIDER=mock phát hóa đơn giả; khi chạy thật dùng nhà cung cấp thật, hoặc none để kế toán xuất hóa đơn ngoài hệ thống');
    if (process.env.EMAIL_DRIVER !== 'smtp') problems.push('DEPLOY_ENV=production cần EMAIL_DRIVER=smtp (hộp thư mô phỏng không gửi thư thật)');
    if (process.env.STAFF_MFA === 'optional') problems.push('STAFF_MFA=optional không được dùng khi DEPLOY_ENV=production');
    if (process.env.TRANSFER_APPROVAL === 'single') problems.push('TRANSFER_APPROVAL=single không được dùng khi DEPLOY_ENV=production (xác nhận chuyển khoản cần hai người)');
    if (process.env.INVOICE_VAT_RATE && !(VAT_RATES as readonly string[]).includes(process.env.INVOICE_VAT_RATE)) problems.push('INVOICE_VAT_RATE phải là KCT, 0, 5, 8 hoặc 10');
  }
  const wk = process.env.BANK_WEBHOOK_KEY;
  if (wk !== undefined && wk !== '' && (wk.length < 32 || /change|example|mau/i.test(wk))) problems.push('BANK_WEBHOOK_KEY phải dài từ 32 ký tự (khóa ngẫu nhiên đặt giống trong SePay), hoặc để trống nếu chưa dùng');
  if (process.env.MEDIA_SEGMENTS === 'signed' && process.env.STORAGE_DRIVER !== 's3') problems.push('MEDIA_SEGMENTS=signed chỉ dùng được với STORAGE_DRIVER=s3');
  if (process.env.STORAGE_DRIVER === 's3') {
    if (!process.env.S3_ACCESS_KEY || !process.env.S3_SECRET_KEY) problems.push('STORAGE_DRIVER=s3 cần S3_ACCESS_KEY và S3_SECRET_KEY (khóa của kho SeaweedFS hoặc kho S3 đang dùng)');
    const pub = process.env.S3_PUBLIC_ENDPOINT;
    if (pub && !pub.startsWith('https://')) problems.push('S3_PUBLIC_ENDPOINT phải là địa chỉ https:// của kho (ví dụ https://kho.tenmien.vn, deploy/nginx/kho.conf)');
    const reachable = !!pub || (process.env.S3_ENDPOINT ?? '') === '' || (process.env.S3_ENDPOINT ?? '').startsWith('https://');
    if (process.env.MEDIA_SEGMENTS === 'signed' && !reachable) problems.push('MEDIA_SEGMENTS=signed cần S3_PUBLIC_ENDPOINT: trình duyệt học viên không đi tới được kho nội bộ ' + process.env.S3_ENDPOINT);
  }
  if (process.env.MEDIA_CDN_BASE && !process.env.MEDIA_CDN_BASE.startsWith('https://')) problems.push('MEDIA_CDN_BASE phải là địa chỉ https:// của CDN đứng trước kho video');
  if (env === 'production' && process.env.OPENAPI === 'on') problems.push('OPENAPI=on không dùng khi DEPLOY_ENV=production (tài liệu API chỉ mở ở máy thử)');
  problems.push(...oidcConfigProblems(true));
  if (!process.env.WEB_ORIGIN?.startsWith('https://')) problems.push('WEB_ORIGIN phải là địa chỉ https:// của trang học viên');
  // Gói SCORM, cmi5 chạy mã của bên thứ ba: luôn phải ở miền khác trang học (kể cả máy demo) để không đọc được phiên đăng nhập.
  const content = process.env.CONTENT_ORIGIN ?? '';
  let sameHost = true;
  try { sameHost = new URL(content).hostname === new URL(process.env.WEB_ORIGIN ?? '').hostname; } catch { /* báo ở dưới */ }
  if (!content.startsWith('https://')) problems.push('CONTENT_ORIGIN phải là địa chỉ https:// của miền phục vụ nội dung gói (SCORM, cmi5)');
  else if (sameHost) problems.push('CONTENT_ORIGIN phải là tên miền khác WEB_ORIGIN (ví dụ https://noidung.tenmien.vn)');
  return problems;
}

/** Gọi lúc khởi động API và worker: dừng ngay nếu cấu hình chạy thật chưa an toàn, thay vì lỗi lúc có người dùng. */
export function assertRuntimeConfig() {
  const problems = runtimeConfigProblems();
  if (problems.length) throw new Error(`Không khởi động được:\n- ${problems.join('\n- ')}`);
}

/**
 * Xác nhận chuyển khoản: two-person (mặc định) cần một người ghi nhận và một người khác duyệt;
 * single chỉ dùng khi chạy thử, bị từ chối khi DEPLOY_ENV=production.
 */
export const transferApprovalMode = (): 'single' | 'two-person' => (process.env.TRANSFER_APPROVAL === 'single' ? 'single' : 'two-person');

/** Thuế suất GTGT ghi trên hóa đơn: KCT (không chịu thuế, thường gặp với dịch vụ dạy học), 0, 5, 8, 10. Kế toán quyết định. */
export const VAT_RATES = ['KCT', '0', '5', '8', '10'] as const;
export const invoiceVatRate = (): (typeof VAT_RATES)[number] => {
  const v = process.env.INVOICE_VAT_RATE ?? 'KCT';
  return (VAT_RATES as readonly string[]).includes(v) ? (v as any) : 'KCT';
};

/** Tài liệu OpenAPI (/docs): mặc định mở khi chạy thử, tắt khi DEPLOY_ENV=production. OPENAPI=on/off để đặt rõ. */
export function openApiEnabled() {
  if (process.env.OPENAPI === 'off') return false;
  if (process.env.OPENAPI === 'on') return true;
  return deployEnv() !== 'production';
}
