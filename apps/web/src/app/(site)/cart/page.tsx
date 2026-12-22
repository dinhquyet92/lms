import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CartView } from '@/components/CartView';
import { getMe, serverApi } from '@/lib/server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Giỏ hàng', robots: { index: false } };

export default async function CartPage() {
  if (!(await getMe())) redirect('/login?next=/cart');
  return <CartView initial={await serverApi('/cart')} />;
}
