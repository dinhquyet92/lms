import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runtimeConfigProblems } from './config.js';
import { edgeAllows, mfaBlocks } from './auth.js';

const BASE: Record<string, string> = {
  NODE_ENV: 'production', VNPAY_HASH_SECRET: 'a'.repeat(40), MEDIA_SIGNING_SECRET: 'b'.repeat(40), MEDIA_MASTER_KEY: 'c'.repeat(64),
  WEB_ORIGIN: 'https://hocvien.example.vn', CONTENT_ORIGIN: 'https://noidung.example.vn',
};
const PROD: Record<string, string> = {
  ...BASE, DEPLOY_ENV: 'production', VNPAY_MODE: 'production', VNPAY_PAY_URL: 'https://pay.vnpay.vn/vpcpay.html', VNPAY_API_URL: 'https://merchant.vnpay.vn/merchant_webapi/api/transaction',
  INVOICE_PROVIDER: 'none', EMAIL_DRIVER: 'smtp',
};
const KEYS = ['NODE_ENV', 'DEPLOY_ENV', 'DEMO_MODE', 'VNPAY_MODE', 'VNPAY_PAY_URL', 'VNPAY_API_URL', 'INVOICE_PROVIDER', 'EMAIL_DRIVER', 'STAFF_MFA', 'VNPAY_HASH_SECRET', 'MEDIA_SIGNING_SECRET', 'MEDIA_MASTER_KEY', 'WEB_ORIGIN', 'CONTENT_ORIGIN', 'STORAGE_DRIVER', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_PUBLIC_ENDPOINT', 'S3_ENDPOINT', 'MEDIA_SEGMENTS'];
let saved: Record<string, string | undefined>;
const withEnv = (env: Record<string, string>) => { for (const k of KEYS) delete process.env[k]; Object.assign(process.env, env); return runtimeConfigProblems(); };

describe('cấu hình chạy thật', () => {
  beforeEach(() => { saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]])); });
  afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  it('cấu hình production đầy đủ thì không có lỗi', () => expect(withEnv(PROD)).toEqual([]));
  it('bắt buộc DEPLOY_ENV', () => expect(withEnv({ ...PROD, DEPLOY_ENV: '' }).join()).toMatch(/DEPLOY_ENV/));
  it('production từ chối DEMO_MODE, sandbox, hóa đơn giả, hộp thư mô phỏng, tắt 2FA', () => {
    const p = withEnv({ ...PROD, DEMO_MODE: 'on', VNPAY_MODE: 'sandbox', VNPAY_PAY_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html', INVOICE_PROVIDER: 'mock', EMAIL_DRIVER: 'mailbox', STAFF_MFA: 'optional' }).join('\n');
    for (const re of [/DEMO_MODE/, /VNPAY_MODE=production/, /VNPAY_PAY_URL/, /INVOICE_PROVIDER=mock/, /EMAIL_DRIVER=smtp/, /STAFF_MFA/]) expect(p).toMatch(re);
  });
  it('staging được dùng sandbox và hóa đơn giả nhưng không được bật DEMO_MODE', () => {
    expect(withEnv({ ...BASE, DEPLOY_ENV: 'staging', VNPAY_MODE: 'sandbox', INVOICE_PROVIDER: 'mock' })).toEqual([]);
    expect(withEnv({ ...BASE, DEPLOY_ENV: 'staging', VNPAY_MODE: 'mock', DEMO_MODE: 'on' }).join()).toMatch(/DEMO_MODE=on chỉ/);
  });
  it('máy demo được dùng cổng giả lập, nhưng miền nội dung vẫn phải tách riêng', () => {
    expect(withEnv({ ...BASE, DEPLOY_ENV: 'demo', VNPAY_MODE: 'mock', DEMO_MODE: 'on' })).toEqual([]);
    expect(withEnv({ ...BASE, DEPLOY_ENV: 'demo', VNPAY_MODE: 'mock', DEMO_MODE: 'on', CONTENT_ORIGIN: 'https://hocvien.example.vn' }).join()).toMatch(/CONTENT_ORIGIN phải là tên miền khác/);
  });
  it('máy lập trình không kiểm tra', () => expect(withEnv({ NODE_ENV: 'development' })).toEqual([]));
  it('kho S3 (SeaweedFS) cần khóa, địa chỉ công khai của kho phải là https', () => {
    const S3 = { ...PROD, STORAGE_DRIVER: 's3', S3_ACCESS_KEY: 'k'.repeat(24), S3_SECRET_KEY: 's'.repeat(64) };
    expect(withEnv(S3)).toEqual([]);
    expect(withEnv({ ...S3, S3_PUBLIC_ENDPOINT: 'https://kho.example.vn' })).toEqual([]);
    expect(withEnv({ ...S3, S3_SECRET_KEY: '' }).join()).toMatch(/S3_ACCESS_KEY và S3_SECRET_KEY/);
    expect(withEnv({ ...S3, S3_PUBLIC_ENDPOINT: 'http://kho.example.vn' }).join()).toMatch(/S3_PUBLIC_ENDPOINT phải là/);
    expect(withEnv({ ...S3, S3_ENDPOINT: 'http://seaweedfs:8333', MEDIA_SEGMENTS: 'signed' }).join()).toMatch(/MEDIA_SEGMENTS=signed cần S3_PUBLIC_ENDPOINT/);
    expect(withEnv({ ...S3, S3_ENDPOINT: 'http://seaweedfs:8333', MEDIA_SEGMENTS: 'signed', S3_PUBLIC_ENDPOINT: 'https://kho.example.vn' })).toEqual([]);
  });
});

describe('tên miền vào (X-LMS-Edge) và bước xác thực hai lớp', () => {
  it('chỉ phục vụ đúng phần theo tên miền', () => {
    expect(edgeAllows(undefined, '/admin/users')).toBe(true); // gọi nội bộ từ máy chủ Next
    expect(edgeAllows('public', '/admin/users')).toBe(false);
    expect(edgeAllows(undefined, '/metrics')).toBe(true); // Prometheus trong mạng nội bộ
    for (const e of ['public', 'backoffice', 'content']) { expect(edgeAllows(e, '/metrics')).toBe(false); expect(edgeAllows(e, '/health/ready')).toBe(false); }
    expect(edgeAllows('public', '/health')).toBe(true);
    expect(edgeAllows('public', '/administrator')).toBe(true);
    expect(edgeAllows('public', '/pkg/t/c/x.html')).toBe(false);
    expect(edgeAllows('public', '/courses')).toBe(true);
    expect(edgeAllows('backoffice', '/admin/users')).toBe(true);
    expect(edgeAllows('backoffice', '/xapi/statements')).toBe(false);
    expect(edgeAllows('content', '/xapi/statements')).toBe(true);
    expect(edgeAllows('content', '/auth/me')).toBe(false);
    expect(edgeAllows('khac', '/courses')).toBe(false);
  });
  it('nhân viên chưa qua bước mã thì không vào /admin khi bắt buộc hoặc đã tự bật', () => {
    expect(mfaBlocks('INSTRUCTOR', '/admin/courses', false, null, 'required')).toBe(true);
    expect(mfaBlocks('INSTRUCTOR', '/admin/courses', false, null, 'optional')).toBe(false);
    expect(mfaBlocks('INSTRUCTOR', '/admin/courses', true, null, 'optional')).toBe(true);
    expect(mfaBlocks('INSTRUCTOR', '/admin/courses', true, new Date(), 'required')).toBe(false);
    expect(mfaBlocks('INSTRUCTOR', '/auth/totp/setup', false, null, 'required')).toBe(false);
    expect(mfaBlocks('LEARNER', '/admin/courses', false, null, 'required')).toBe(false);
  });
});
