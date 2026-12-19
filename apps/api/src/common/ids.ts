import { createHash, randomBytes, randomInt } from 'node:crypto';
import { v7 } from 'uuid';

/** UUID v7: sắp xếp theo thời gian, không đoán được. */
export const newId = (): string => v7();

/** Băm token/mã một chiều để lưu DB (không bao giờ lưu bản rõ). */
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bỏ ký tự dễ nhầm 0/O, 1/I
/** Mã kích hoạt 16 ký tự ngẫu nhiên, nhóm 4 cho dễ đọc: XXXX-XXXX-XXXX-XXXX */
export function newActivationCode(): string {
  let s = '';
  for (let i = 0; i < 16; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s.match(/.{4}/g)!.join('-');
}
export const normalizeCode = (c: string): string => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
