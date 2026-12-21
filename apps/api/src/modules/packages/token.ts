import { createHmac, timingSafeEqual } from 'node:crypto';
import { mediaSigningSecret } from '../../common/config.js';

/** Vé mở gói nội dung: gắn người học, bài, gói, phiên bản; hết hạn sau vài giờ. Đi trong đường dẫn nên miền nội dung không cần cookie. */
export interface PkgTicket { u: string; l: string; c: string; k: string; v: string | null; x: number; r?: 1 }
const sign = (s: string) => createHmac('sha256', `pkg:${mediaSigningSecret()}`).update(s).digest('base64url');

export function issueTicket(t: Omit<PkgTicket, 'x'>, ttlSec = 6 * 3600): string {
  const body = Buffer.from(JSON.stringify({ ...t, x: Math.floor(Date.now() / 1000) + ttlSec })).toString('base64url');
  return `${body}.${sign(body)}`;
}
export function readTicket(tok: string): PkgTicket | null {
  const [body, sig] = String(tok ?? '').split('.');
  if (!body || !sig || body.length > 2000) return null;
  const want = Buffer.from(sign(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString()) as PkgTicket;
    return t.x > Date.now() / 1000 ? t : null;
  } catch { return null; }
}
/** Miền phục vụ nội dung gói. Chạy thật phải là một miền riêng (ví dụ noidung.tenmien.vn) trỏ vào API. */
export const contentOrigin = () => (process.env.CONTENT_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
export const webOrigin = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
