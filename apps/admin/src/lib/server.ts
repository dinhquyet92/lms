import 'server-only';
import { cookies } from 'next/headers';

const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

export class ServerApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Gọi API từ máy chủ Next, chuyển tiếp cookie phiên của người dùng. Không lưu đệm. */
export async function serverApi<T = any>(path: string): Promise<T> {
  const sid = (await cookies()).get('lms_sid')?.value;
  const r = await fetch(`${API}${path}`, { headers: sid ? { cookie: `lms_sid=${sid}` } : {}, cache: 'no-store' });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new ServerApiError(r.status, Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? `Lỗi ${r.status}`);
  return data as T;
}

/** Trả null khi chưa đăng nhập, không có quyền hoặc không tìm thấy. */
export async function trySafe<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e) { if (e instanceof ServerApiError && [401, 403, 404].includes(e.status)) return null; throw e; }
}

export interface Me { id: string; email: string; fullName: string; role: string; orgId: string | null }
export async function getMe(): Promise<Me | null> {
  try { return (await serverApi<{ user: Me | null }>('/auth/me')).user; } catch { return null; }
}

export const SITE_URL = process.env.SITE_URL ?? "http://localhost:3000";

export type Role = 'ADMIN' | 'ACCOUNTANT' | 'INSTRUCTOR' | 'ORG_MANAGER' | 'LEARNER';
export const STAFF: Role[] = ['ADMIN', 'ACCOUNTANT', 'INSTRUCTOR', 'ORG_MANAGER'];
