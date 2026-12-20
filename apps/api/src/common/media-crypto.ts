import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mediaMasterKey } from './config.js';

/**
 * Khóa giải mã của từng video được mã hóa bằng khóa chủ (AES-256-GCM) rồi lưu trong cơ sở dữ liệu,
 * không nằm cạnh file video trong kho file. Định dạng: iv (12 byte) | tag (16 byte) | bản mã.
 */
export function sealMediaKey(raw: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', mediaMasterKey(), iv);
  const ct = Buffer.concat([c.update(raw), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

export function openMediaKey(sealed: Uint8Array): Buffer {
  const b = Buffer.from(sealed);
  const d = createDecipheriv('aes-256-gcm', mediaMasterKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
