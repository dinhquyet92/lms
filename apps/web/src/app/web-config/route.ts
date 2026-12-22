import { NextResponse } from 'next/server';
import { ADMIN_URL, getMe, isStaff, serverApi } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * Phần đầu trang theo người xem: người đang đăng nhập, số khóa trong giỏ, chế độ demo.
 * Trang công khai được dựng sẵn cho mọi người nên phần này trình duyệt hỏi riêng sau khi tải trang.
 */
export async function GET() {
  const me = await getMe();
  let cartCount = 0;
  if (me) { try { cartCount = (await serverApi<{ count: number }>('/cart/count')).count; } catch { /* giỏ tạm lỗi: hiện 0 */ } }
  return NextResponse.json(
    { demo: process.env.DEMO_MODE === 'on', me, cartCount, adminUrl: me && isStaff(me.role) ? ADMIN_URL : null },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
