import { describe, expect, it } from 'vitest';
import { base32Encode, hotp, verifyTotp, TOTP_STEP_MS } from './totp.js';

// Bộ số thử của RFC 6238 (SHA1, khóa ASCII "12345678901234567890"), lấy 6 chữ số cuối của mã 8 chữ số
const KEY = Buffer.from('12345678901234567890');

describe('totp', () => {
  it('khớp bộ số thử RFC 6238', () => {
    expect(hotp(KEY, Math.floor(59_000 / TOTP_STEP_MS))).toBe('287082');
    expect(hotp(KEY, Math.floor(1111111109_000 / TOTP_STEP_MS))).toBe('081804');
    expect(hotp(KEY, Math.floor(1234567890_000 / TOTP_STEP_MS))).toBe('005924');
    expect(hotp(KEY, Math.floor(2000000000_000 / TOTP_STEP_MS))).toBe('279037');
  });
  it('base32 theo RFC 4648', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Encode(KEY)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });
  it('nhận mã lệch một bước, từ chối mã sai và mã đã dùng', () => {
    const now = 1234567890_000;
    const step = Math.floor(now / TOTP_STEP_MS);
    expect(verifyTotp(KEY, hotp(KEY, step), null, now)).toBe(step);
    expect(verifyTotp(KEY, hotp(KEY, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(KEY, hotp(KEY, step - 3), null, now)).toBeNull();
    expect(verifyTotp(KEY, '12345', null, now)).toBeNull();
    expect(verifyTotp(KEY, hotp(KEY, step), step, now)).toBeNull();
  });
});
