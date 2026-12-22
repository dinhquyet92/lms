import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';

export const dynamic = 'force-dynamic';

/** API gọi khi khóa học, combo thay đổi: làm mới ngay các trang dựng sẵn có thẻ tương ứng. Chỉ gọi được từ mạng nội bộ có khóa. */
export async function POST(req: Request) {
  const want = process.env.REVALIDATE_SECRET ?? '';
  const got = req.headers.get('x-revalidate-secret') ?? '';
  if (!want || want.length !== got.length || !timingSafeEqual(Buffer.from(want), Buffer.from(got))) return NextResponse.json({ ok: false }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const tags: string[] = Array.isArray(body.tags) ? body.tags.filter((t: unknown) => typeof t === 'string' && /^[a-z]+(:[a-z0-9-]+)?$/.test(t)).slice(0, 50) : [];
  for (const t of tags) revalidateTag(t, { expire: 0 });
  return NextResponse.json({ ok: true, tags });
}
