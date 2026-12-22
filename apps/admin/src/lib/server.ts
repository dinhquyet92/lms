import 'server-only';
import { cookies } from 'next/headers';

const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';
/** Tên cookie phiên do API đặt; chạy thật có tiền tố __Host- (xem common/auth.ts của API). */
// API đặt __Host-lms_sid khi chạy NODE_ENV=production, lms_sid khi chạy thử; trang web luôn build production nên nhận cả hai tên
const SIDS = ['__Host-lms_sid', 'lms_sid'];

export class ServerApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Gọi API từ máy chủ Next, chuyển tiếp cookie phiên của người dùng. Không lưu đệm. */
export async function serverApi<T = any>(path: string): Promise<T> {
  const jar = await cookies();
  const name = SIDS.find((n) => jar.get(n)?.value);
  const sid = name ? jar.get(name)!.value : undefined;
  const r = await fetch(`${API}${path}`, { headers: sid ? { cookie: `${name}=${sid}` } : {}, cache: 'no-store' });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new ServerApiError(r.status, Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? `Lỗi ${r.status}`);
  return data as T;
}

/** Danh sách có phân trang: API trả tổng số dòng trong header X-Total-Count. */
export async function serverApiPaged<T = any>(path: string): Promise<{ rows: T[]; total: number }> {
  const jar = await cookies();
  const name = SIDS.find((n) => jar.get(n)?.value);
  const sid = name ? jar.get(name)!.value : undefined;
  const r = await fetch(`${API}${path}`, { headers: sid ? { cookie: `${name}=${sid}` } : {}, cache: 'no-store' });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new ServerApiError(r.status, Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? `Lỗi ${r.status}`);
  return { rows: data as T[], total: Number(r.headers.get('x-total-count') ?? (Array.isArray(data) ? data.length : 0)) };
}

/** Trả null khi chưa đăng nhập, không có quyền hoặc không tìm thấy. */
export async function trySafe<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e) { if (e instanceof ServerApiError && [401, 403, 404].includes(e.status)) return null; throw e; }
}

export interface Me { id: string; email: string; fullName: string; role: string; orgId: string | null }
export async function getMe(): Promise<Me | null> {
  try { return (await serverApi<{ user: Me | null }>('/auth/me')).user; } catch { return null; }
}
/** Trạng thái xác thực hai lớp và xác minh email của phiên hiện tại. */
export interface MfaStatus { enabled: boolean; verified: boolean; required: boolean; emailVerified: boolean; hasPassword?: boolean; ssoLinked?: boolean }
export async function getSession(): Promise<{ user: Me | null; mfa: MfaStatus | null }> {
  try { return await serverApi('/auth/me'); } catch { return { user: null, mfa: null }; }
}

export const SITE_URL = process.env.SITE_URL ?? "http://localhost:3000";

export type Role = 'ADMIN' | 'ACCOUNTANT' | 'INSTRUCTOR' | 'ORG_MANAGER' | 'LEARNER';
export const STAFF: Role[] = ['ADMIN', 'ACCOUNTANT', 'INSTRUCTOR', 'ORG_MANAGER'];

/** Nút đăng nhập một lần (SSO, ví dụ WSO2): null khi API chưa bật OIDC. */
export async function ssoInfo(): Promise<{ label: string } | null> {
  try { const r = await serverApi<{ enabled: boolean; label?: string }>('/auth/sso'); return r.enabled ? { label: r.label ?? 'Đăng nhập một lần (SSO)' } : null; } catch { return null; }
}
