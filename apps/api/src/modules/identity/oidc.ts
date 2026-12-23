import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

/**
 * Đăng nhập một lần (SSO) qua OpenID Connect: WSO2 Identity Server, Keycloak, Microsoft Entra... đều dùng được.
 * Bật khi đặt OIDC_ISSUER. Luồng Authorization Code + PKCE, client bí mật (client_secret_basic).
 */
export interface OidcConfig {
  issuer: string;
  discoveryUrl: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  /** Chữ trên nút đăng nhập */
  label: string;
  /** Lần đầu đăng nhập mà chưa có tài khoản LMS: tự tạo tài khoản học viên */
  jit: boolean;
  /** Tin email IdP gửi là đã xác minh (IdP của chính đơn vị) dù không có claim email_verified=true */
  trustEmail: boolean;
  /** Giá trị amr (cách đăng nhập bên IdP) được coi là đã qua xác thực hai lớp; trống = nhân viên luôn nhập mã TOTP của LMS */
  mfaAmr: string[];
  /** Đăng xuất LMS thì đăng xuất luôn phiên bên IdP */
  singleLogout: boolean;
  /** Tên claim chứa mã sinh viên/cán bộ do nhà trường cấp (ví dụ student_code). Trống = chỉ nối theo email như trước */
  codeClaim: string;
  /** Tên claim chứa danh sách nhóm của người dùng bên IdP */
  groupsClaim: string;
  /** Nhóm IdP -> vai trò LMS. Chỉ INSTRUCTOR, ACCOUNTANT, ORG_MANAGER; không bao giờ ADMIN */
  groupRoles: Record<string, 'INSTRUCTOR' | 'ACCOUNTANT' | 'ORG_MANAGER'>;
}

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const on = (v: string | undefined, dflt: boolean) => (v === 'on' ? true : v === 'off' ? false : dflt);

export function oidcConfig(): OidcConfig | null {
  const issuer = process.env.OIDC_ISSUER?.trim().replace(/\/+$/, '');
  if (!issuer) return null;
  return {
    issuer,
    discoveryUrl: process.env.OIDC_DISCOVERY_URL?.trim() || `${issuer}/.well-known/openid-configuration`,
    clientId: process.env.OIDC_CLIENT_ID?.trim() ?? '',
    clientSecret: process.env.OIDC_CLIENT_SECRET?.trim() ?? '',
    scopes: process.env.OIDC_SCOPES?.trim() || 'openid email profile',
    label: process.env.OIDC_LABEL?.trim() || 'Đăng nhập một lần (SSO)',
    jit: on(process.env.OIDC_JIT, true),
    trustEmail: on(process.env.OIDC_TRUST_EMAIL, false),
    mfaAmr: list(process.env.OIDC_MFA_AMR).map((s) => s.toLowerCase()),
    singleLogout: on(process.env.OIDC_SINGLE_LOGOUT, true),
    codeClaim: process.env.OIDC_CODE_CLAIM?.trim() ?? '',
    groupsClaim: process.env.OIDC_GROUPS_CLAIM?.trim() || 'groups',
    groupRoles: parseGroupRoles(process.env.OIDC_GROUP_ROLES),
  };
}

const MAPPABLE = ['INSTRUCTOR', 'ACCOUNTANT', 'ORG_MANAGER'] as const;
/** "INSTRUCTOR=gv,giangvien;ACCOUNTANT=ketoan" -> { gv: 'INSTRUCTOR', giangvien: 'INSTRUCTOR', ketoan: 'ACCOUNTANT' }. Bỏ qua vai trò khác (kể cả ADMIN). */
export function parseGroupRoles(v: string | undefined): OidcConfig['groupRoles'] {
  const out: OidcConfig['groupRoles'] = {};
  for (const part of (v ?? '').split(';')) {
    const [role, groups] = part.split('=').map((x) => x?.trim() ?? '');
    if (!(MAPPABLE as readonly string[]).includes(role)) continue;
    for (const g of list(groups)) out[g.toLowerCase()] = role as (typeof MAPPABLE)[number];
  }
  return out;
}

/** Mã sinh viên/cán bộ từ claim đã cấu hình; null nếu không cấu hình, thiếu hoặc dạng lạ (chỉ chữ, số, . _ -). */
export function codeFromClaims(c: OidcConfig, info: Record<string, any>): string | null {
  if (!c.codeClaim) return null;
  const v = info[c.codeClaim];
  return typeof v === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(v.trim()) ? v.trim() : null;
}

/** Vai trò LMS cao nhất theo nhóm IdP; null nếu không nhóm nào khớp. Thứ tự ưu tiên: ORG_MANAGER, ACCOUNTANT, INSTRUCTOR. */
export function roleFromGroups(c: OidcConfig, info: Record<string, any>): (typeof MAPPABLE)[number] | null {
  const raw = info[c.groupsClaim];
  const groups: string[] = Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : typeof raw === 'string' ? list(raw) : [];
  const roles = new Set(groups.map((g) => c.groupRoles[g.toLowerCase()]).filter(Boolean));
  return (['ORG_MANAGER', 'ACCOUNTANT', 'INSTRUCTOR'] as const).find((r) => roles.has(r)) ?? null;
}

/** Lỗi cấu hình SSO (gọi trong runtimeConfigProblems khi chạy thật). */
export function oidcConfigProblems(production: boolean): string[] {
  const c = oidcConfig();
  if (!c) return [];
  const p: string[] = [];
  if (production && !c.issuer.startsWith('https://')) p.push('OIDC_ISSUER phải là địa chỉ https:// của máy chủ đăng nhập (WSO2)');
  if (!c.clientId) p.push('OIDC_CLIENT_ID chưa đặt (Client ID của ứng dụng tạo trong WSO2)');
  if (c.clientSecret.length < 16) p.push('OIDC_CLIENT_SECRET chưa đặt hoặc quá ngắn (Client secret của ứng dụng trong WSO2)');
  if (!c.scopes.split(/\s+/).includes('openid')) p.push('OIDC_SCOPES phải có openid');
  if (production && !(process.env.ADMIN_ORIGIN ?? '').startsWith('https://')) p.push('ADMIN_ORIGIN phải là địa chỉ https:// của trang quản trị khi bật SSO');
  return p;
}

export interface OidcMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  end_session_endpoint?: string;
  id_token_signing_alg_values_supported?: string[];
}

let meta: { url: string; at: number; data: OidcMetadata } | null = null;
let jwks: { url: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;

/** Đọc tài liệu khám phá của IdP, giữ 1 giờ. */
export async function oidcMetadata(c: OidcConfig): Promise<OidcMetadata> {
  if (meta && meta.url === c.discoveryUrl && Date.now() - meta.at < 3600_000) return meta.data;
  const r = await fetch(c.discoveryUrl, { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`Không đọc được ${c.discoveryUrl}: HTTP ${r.status}`);
  const data = (await r.json()) as OidcMetadata;
  // Chặn tài liệu khám phá của IdP khác (theo OIDC Discovery 1.0 mục 4.3)
  if (data.issuer?.replace(/\/+$/, '') !== c.issuer) throw new Error(`issuer trong tài liệu khám phá (${data.issuer}) khác OIDC_ISSUER (${c.issuer})`);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) if (!data[k]) throw new Error(`Tài liệu khám phá thiếu ${k}`);
  meta = { url: c.discoveryUrl, at: Date.now(), data };
  return data;
}

let jwksReloadAt = 0;
/**
 * Kiểm chữ ký theo JWKS của IdP. Chữ ký sai mà khóa đã giữ lâu hơn 30 giây: đọc lại JWKS một lần rồi thử lại
 * (IdP đổi khóa nhưng giữ nguyên kid, ví dụ sau khi thay keystore của WSO2).
 */
async function verifyWithJwks(m: OidcMetadata, token: string, opts: Parameters<typeof jwtVerify>[2]) {
  try {
    return await jwtVerify(token, oidcJwks(m), opts);
  } catch (e: any) {
    if (e?.code !== 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' || Date.now() - jwksReloadAt < 30_000) throw e;
    jwksReloadAt = Date.now();
    jwks = null;
    return jwtVerify(token, oidcJwks(m), opts);
  }
}

export function oidcJwks(m: OidcMetadata) {
  if (!jwks || jwks.url !== m.jwks_uri) jwks = { url: m.jwks_uri, set: createRemoteJWKSet(new URL(m.jwks_uri), { timeoutDuration: 10_000, cooldownDuration: 30_000 }) };
  return jwks.set;
}

/** Chỉ để kiểm thử: quên tài liệu khám phá và khóa đã giữ. */
export function resetOidcCache() { meta = null; jwks = null; }

export const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

const ALGS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384'];

/** Kiểm tra id_token: chữ ký theo JWKS của IdP, iss, aud, hạn, nonce, azp (OIDC Core 3.1.3.7). */
export async function verifyIdToken(c: OidcConfig, m: OidcMetadata, idToken: string, nonce: string): Promise<JWTPayload> {
  const { payload } = await verifyWithJwks(m, idToken, { issuer: m.issuer, audience: c.clientId, algorithms: ALGS, clockTolerance: 60, requiredClaims: ['sub', 'iat', 'exp'] });
  if (payload.nonce !== nonce) throw new Error('nonce không khớp');
  if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== c.clientId) throw new Error('azp không khớp');
  return payload;
}

export const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

/** Kiểm tra logout_token của đăng xuất qua kênh sau (OIDC Back-Channel Logout 1.0 mục 2.6). */
export async function verifyLogoutToken(c: OidcConfig, m: OidcMetadata, token: string): Promise<JWTPayload & { sid?: string }> {
  const { payload } = await verifyWithJwks(m, token, { issuer: m.issuer, audience: c.clientId, algorithms: ALGS, clockTolerance: 60, maxTokenAge: '10m', requiredClaims: ['iat', 'jti'] });
  const events = payload.events as Record<string, unknown> | undefined;
  if (!events || typeof events[BACKCHANNEL_EVENT] !== 'object') throw new Error('Thiếu sự kiện backchannel-logout');
  if ('nonce' in payload) throw new Error('logout_token không được có nonce');
  if (!payload.sub && !payload.sid) throw new Error('logout_token thiếu sub và sid');
  return payload as JWTPayload & { sid?: string };
}

/** Cách đăng nhập bên IdP (amr) có tính là xác thực hai lớp theo OIDC_MFA_AMR không. */
export function amrIsMfa(c: OidcConfig, amr: unknown): boolean {
  if (!c.mfaAmr.length || !Array.isArray(amr)) return false;
  return amr.some((a) => typeof a === 'string' && c.mfaAmr.includes(a.toLowerCase()));
}

/** Chỉ quay về đường dẫn trong cùng trang: chặn //trang-la, /\trang-la và địa chỉ tuyệt đối. */
export function safeRelative(n: unknown): string | null {
  if (typeof n !== 'string' || !n.startsWith('/') || n.startsWith('//') || n.includes('\\') || n.length > 500) return null;
  try { const u = new URL(n, 'http://x'); return u.host === 'x' ? u.pathname + u.search + u.hash : null; } catch { return null; }
}
