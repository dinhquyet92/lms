import { redirect } from 'next/navigation';
import { CheckoutForm } from '@/components/CheckoutForm';
import { getMe, serverApi } from '@/lib/server';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Thanh toán giỏ hàng' };

/** Thanh toán cả giỏ hàng: một đơn nhiều khóa. */
export default async function CheckoutCart() {
  const me = await getMe();
  if (!me) redirect('/login?next=/cart');
  const cart = await serverApi<{ items: { slug: string }[] }>('/cart');
  if (!cart.items.length) redirect('/cart');
  return <CheckoutForm selection={{ courseSlugs: cart.items.map((i) => i.slug) }} email={me.email} demo={process.env.DEMO_MODE === 'on'} back={{ href: '/cart', label: 'Quay lại giỏ hàng' }} />;
}
