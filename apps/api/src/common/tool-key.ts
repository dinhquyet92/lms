import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { exportJWK, generateKeyPair, importJWK, type JWK } from 'jose';
import { mediaMasterKey } from './config.js';
import { newId } from './ids.js';

/**
 * Khóa RSA của hệ thống, dùng ký JWT gửi đi (LTI 1.3: deep linking, xin token dịch vụ; Open Badges: chứng nhận).
 * Tạo lần đầu khi cần; khóa riêng lưu trong CSDL đã mã hóa AES-256-GCM bằng khóa chủ (MEDIA_MASTER_KEY).
 */
let cache: { kid: string; privateKey: CryptoKey; publicJwk: JWK } | null = null;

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

export async function toolKey(prisma: any) {
  if (cache) return cache;
  let row = await prisma.toolKey.findFirst({ orderBy: { createdAt: 'desc' } });
  if (!row) {
    const { publicKey, privateKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
    const kid = newId();
    const pub = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
    const priv = { ...(await exportJWK(privateKey)), kid, alg: 'RS256' };
    row = await prisma.toolKey.upsert({ where: { kid }, update: {}, create: { kid, publicJwk: pub, privateEnc: enc(JSON.stringify(priv)) } });
  }
  const privateKey = (await importJWK(JSON.parse(dec(row.privateEnc)), 'RS256')) as CryptoKey;
  cache = { kid: row.kid, privateKey, publicJwk: row.publicJwk };
  return cache;
}

export async function jwks(prisma: any) {
  const rows = await prisma.toolKey.findMany({ orderBy: { createdAt: 'desc' }, take: 3 });
  if (!rows.length) await toolKey(prisma);
  return { keys: (rows.length ? rows : await prisma.toolKey.findMany()).map((r: any) => r.publicJwk) };
}
