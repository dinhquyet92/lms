import { notFound, redirect } from 'next/navigation';
import { OrderStatus } from '@/components/OrderStatus';
import { getMe, serverApi, trySafe } from '@/lib/server';

export const metadata = { title: 'Đơn hàng' };

/** Return URL của VNPay trỏ về trang này. Trang không tin tham số trên URL: chỉ đọc trạng thái đơn (do IPN cập nhật). */
export default async function OrderPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ coupon?: string }> }) {
  const { code } = await params;
  const dropped = (await searchParams).coupon === 'dropped';
  if (!(await getMe())) redirect(`/login?next=/orders/${code}`);
  const o = await trySafe(serverApi(`/orders/${encodeURIComponent(code)}`));
  if (!o) notFound();
  return (
    <>
      {dropped && <div className="container-sm" style={{ paddingTop: 24 }}><div className="notice notice-warn">Mã ưu đãi của đơn cũ không còn dùng được nên đơn mới tính theo giá đầy đủ.</div></div>}
      <OrderStatus initial={o} />
    </>
  );
}
