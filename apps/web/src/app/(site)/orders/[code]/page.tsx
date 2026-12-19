import { notFound, redirect } from 'next/navigation';
import { OrderStatus } from '@/components/OrderStatus';
import { getMe, serverApi, trySafe } from '@/lib/server';

export const metadata = { title: 'Đơn hàng' };

/** Return URL của VNPay trỏ về trang này. Trang không tin tham số trên URL: chỉ đọc trạng thái đơn (do IPN cập nhật). */
export default async function OrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!(await getMe())) redirect(`/login?next=/orders/${code}`);
  const o = await trySafe(serverApi(`/orders/${encodeURIComponent(code)}`));
  if (!o) notFound();
  return <OrderStatus initial={o} />;
}
