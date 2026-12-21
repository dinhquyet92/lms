import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Chặn gọi ra địa chỉ nội bộ (SSRF) khi máy chủ gọi tới địa chỉ do bên ngoài khai: dịch vụ LTI của nền tảng,
 * JWKS, cột điểm, danh sách lớp. Chỉ nhận https, tên miền trỏ tới địa chỉ công cộng, và (nếu có danh sách) đúng các máy đã đăng ký.
 * LTI_ALLOW_INSECURE=on cho phép http và địa chỉ nội bộ để thử trên máy lập trình; bị từ chối khi chạy thật.
 */
export class OutboundError extends Error {}

export const insecureOutboundAllowed = () => process.env.LTI_ALLOW_INSECURE === 'on' && process.env.NODE_ENV !== 'production';

/** Địa chỉ IPv4, IPv6 không phải công cộng: loopback, mạng riêng, link-local (169.254.x.x gồm máy chủ metadata đám mây), CGNAT... */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

export async function assertSafeUrl(raw: string, allowedHosts?: string[]): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new OutboundError('Địa chỉ không hợp lệ'); }
  const insecure = insecureOutboundAllowed();
  if (u.protocol !== 'https:' && !(insecure && u.protocol === 'http:')) throw new OutboundError(`Chỉ nhận địa chỉ https: ${u.origin}`);
  if (u.username || u.password) throw new OutboundError('Địa chỉ không được chứa tên đăng nhập, mật khẩu');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (allowedHosts && !allowedHosts.includes(host)) throw new OutboundError(`Máy ${host} không thuộc nền tảng đã đăng ký`);
  if (!insecure) {
    const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => { throw new OutboundError(`Không phân giải được tên miền ${host}`); });
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new OutboundError(`Không gọi tới địa chỉ nội bộ: ${host}`);
  }
  return u;
}

/** fetch qua kiểm tra trên; không đi theo chuyển hướng (chuyển hướng có thể dẫn vào mạng nội bộ). */
export async function safeFetch(raw: string, init: RequestInit, allowedHosts?: string[]) {
  const u = await assertSafeUrl(raw, allowedHosts);
  return fetch(u, { ...init, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(15_000) });
}

/** Các máy của một nền tảng LTI (lấy từ địa chỉ đã đăng ký): dịch vụ điểm, danh sách lớp phải nằm trên các máy này. */
export function platformHosts(p: { issuer: string; authLoginUrl: string; authTokenUrl: string; jwksUrl: string }) {
  const hs = new Set<string>();
  for (const x of [p.issuer, p.authLoginUrl, p.authTokenUrl, p.jwksUrl]) {
    try { hs.add(new URL(x).hostname.toLowerCase()); } catch { /* bỏ qua */ }
  }
  return [...hs];
}

/** Giữ địa chỉ dịch vụ nền tảng gửi trong id_token chỉ khi nằm trên máy của nền tảng; không thì bỏ. */
export function onPlatformHost(raw: unknown, hosts: string[]): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    return hosts.includes(u.hostname.toLowerCase()) && (u.protocol === 'https:' || (insecureOutboundAllowed() && u.protocol === 'http:')) ? raw : null;
  } catch { return null; }
}
