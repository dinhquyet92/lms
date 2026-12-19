'use client';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Gọi API từ trình duyệt qua /api (cùng nguồn). Mọi yêu cầu ghi gửi kèm header chống CSRF. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET');
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['x-lms-csrf'] = '1';
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? `Lỗi ${r.status}`;
    throw new ApiError(r.status, r.status === 429 ? 'Bạn thao tác quá nhanh, hãy đợi một phút rồi thử lại' : msg);
  }
  return data as T;
}
