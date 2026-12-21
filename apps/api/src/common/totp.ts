import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Mã xác thực một lần theo thời gian (TOTP, RFC 6238): HMAC-SHA1, bước 30 giây, 6 chữ số.
 * Dùng được với Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden...
 */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_MS = 30_000;

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Khóa bí mật mới: 20 byte (160 bit) như RFC 4226 khuyến nghị. */
export const newTotpSecret = () => randomBytes(20);

export function hotp(key: Buffer, counter: number, digits = 6): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', key).update(c).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, '0');
}

/**
 * Kiểm tra mã; chấp nhận lệch một bước (đồng hồ điện thoại nhanh hay chậm 30 giây).
 * Trả về số bước đã dùng để lưu lại, chặn dùng lại cùng một mã (hoặc mã cũ hơn); null nếu sai.
 */
export function verifyTotp(key: Buffer, code: string, lastStep: number | null, now = Date.now()): number | null {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const step = Math.floor(now / TOTP_STEP_MS);
  for (const d of [0, -1, 1]) {
    const s = step + d;
    if (lastStep !== null && s <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(c))) return s;
  }
  return null;
}

/** Địa chỉ otpauth:// để ứng dụng xác thực quét mã QR. */
export function otpauthUrl(key: Buffer, account: string, issuer: string) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${base32Encode(key)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
