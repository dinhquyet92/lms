import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Webhook của UniLib (docs/dac-ta/events.md của UniLib, mục 4.1): thân CloudEvents 1.0, header
 * `X-UniLib-Signature: t=<giây>,v1=<hex>` với v1 = HMAC-SHA256(khoá, "<t>.<thân>"). Lúc xoay khoá có hai v1 cùng hiệu lực.
 */
export const TOLERANCE_SEC = 300;

const hex = (s: string) => /^[0-9a-f]{64}$/i.test(s);

/** Khoá ký: LIBRARY_WEBHOOK_SECRET, nhiều khoá ngăn bằng dấu phẩy (đang xoay khoá). Trống thì không nhận webhook. */
export function webhookSecrets(): string[] {
  return (process.env.LIBRARY_WEBHOOK_SECRET ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function verifySignature(header: string | undefined, body: Buffer, secrets: string[], nowMs = Date.now()): boolean {
  if (!header || !secrets.length) return false;
  let t = ''; const v1: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim();
    if (k === 't') t = v; else if (k === 'v1' && hex(v)) v1.push(v.toLowerCase());
  }
  const ts = Number(t);
  if (!/^\d{1,12}$/.test(t) || !v1.length || Math.abs(nowMs / 1000 - ts) > TOLERANCE_SEC) return false;
  const signed = Buffer.concat([Buffer.from(`${t}.`), body]);
  for (const secret of secrets) {
    const want = createHmac('sha256', secret).update(signed).digest();
    if (v1.some((h) => { const got = Buffer.from(h, 'hex'); return got.length === want.length && timingSafeEqual(got, want); })) return true;
  }
  return false;
}

export interface CloudEvent { id: string; type: string; time: Date; data: any }

/** Đọc CloudEvents; null nếu thiếu id, type hoặc time không hợp lệ. */
export function parseCloudEvent(raw: unknown): CloudEvent | null {
  const e = raw as any;
  if (!e || typeof e !== 'object' || e.specversion !== '1.0') return null;
  if (typeof e.id !== 'string' || !e.id || e.id.length > 100 || typeof e.type !== 'string' || e.type.length > 200) return null;
  const time = new Date(e.time);
  if (Number.isNaN(time.getTime())) return null;
  return { id: e.id, type: e.type, time, data: e.data && typeof e.data === 'object' ? e.data : {} };
}

export const READINGLIST_UPDATED = 'vn.edu.unilib.readinglist.updated.v1';
export const WEBHOOK_PING = 'vn.edu.unilib.webhook.ping.v1';
