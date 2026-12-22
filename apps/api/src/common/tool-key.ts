import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { exportJWK, generateKeyPair, importJWK, type JWK } from 'jose';
import { mediaMasterKey } from './config.js';
import { newId } from './ids.js';

/**
 * Khóa RSA của hệ thống, dùng ký JWT gửi đi (LTI 1.3: deep linking, xin token dịch vụ; Open Badges: chứng nhận).
 * Tạo lần đầu khi cần; khóa riêng lưu trong CSDL đã mã hóa AES-256-GCM bằng khóa chủ (MEDIA_MASTER_KEY).
 */


const enc = (s: string) => {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', mediaMasterKey(), iv);
  const body = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
};
const dec = (s: string) => {
  const [iv, tag, body] = s.split('.').map((x) => Buffer.from(x, 'base64'));
  const d = createDecipheriv('aes-256-gcm', mediaMasterKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
};

export type KeyPurpose = 'lti' | 'badge';
const CACHE_MS = 10 * 60_000;
const caches = new Map<KeyPurpose, { kid: string; privateKey: CryptoKey; publicJwk: JWK; at: number }>();

async function createKey(prisma: any, purpose: KeyPurpose) {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
  const kid = newId();
  const pub = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
  const priv = { ...(await exportJWK(privateKey)), kid, alg: 'RS256' };
  return prisma.toolKey.create({ data: { kid, purpose, publicJwk: pub, privateEnc: enc(JSON.stringify(priv)) } });
}

/**
 * Khóa ký đang dùng cho một mục đích. LTI và huy hiệu dùng hai khóa riêng: lộ hay thay khóa của bên này
 * không ảnh hưởng bên kia. Các tiến trình đọc lại khóa sau 10 phút, nên sau khi thay khóa vẫn có thể ký bằng khóa cũ
 * trong vài phút; khóa cũ vẫn công bố trong JWKS nên chữ ký đó vẫn kiểm tra được.
 */
export async function toolKey(prisma: any, purpose: KeyPurpose) {
  const c = caches.get(purpose);
  if (c && Date.now() - c.at < CACHE_MS) return c;
  let row = await prisma.toolKey.findFirst({ where: { purpose, retiredAt: null }, orderBy: { createdAt: 'desc' } });
  if (!row) row = await createKey(prisma, purpose);
  const privateKey = (await importJWK(JSON.parse(dec(row.privateEnc)), 'RS256')) as CryptoKey;
  const v = { kid: row.kid, privateKey, publicJwk: row.publicJwk, at: Date.now() };
  caches.set(purpose, v);
  return v;
}

/** JWKS công khai: khóa đang dùng, các khóa đã thay gần nhất và khóa dùng chung của bản cũ (để kiểm tra chữ ký đã phát). */
export async function jwks(prisma: any, purpose: KeyPurpose) {
  let rows = await prisma.toolKey.findMany({ where: { purpose: { in: [purpose, 'shared'] } }, orderBy: { createdAt: 'desc' }, take: 5 });
  if (!rows.some((r: any) => r.purpose === purpose && !r.retiredAt)) {
    await toolKey(prisma, purpose);
    rows = await prisma.toolKey.findMany({ where: { purpose: { in: [purpose, 'shared'] } }, orderBy: { createdAt: 'desc' }, take: 5 });
  }
  return { keys: rows.map((r: any) => r.publicJwk) };
}

/** Thay khóa: khóa đang dùng chuyển sang đã thay (vẫn trong JWKS), tạo khóa mới để ký từ nay. */
export async function rotateKey(prisma: any, purpose: KeyPurpose) {
  await prisma.toolKey.updateMany({ where: { purpose, retiredAt: null }, data: { retiredAt: new Date() } });
  const row = await createKey(prisma, purpose);
  caches.delete(purpose);
  return { kid: row.kid };
}
