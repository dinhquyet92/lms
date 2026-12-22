import { redirect } from 'next/navigation';
import { CheckoutForm } from '@/components/CheckoutForm';
import { getMe, serverApi, trySafe } from '@/lib/server';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Thanh toán combo' };

export default async function CheckoutBundle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const me = await getMe();
  if (!me) redirect(`/login?next=/checkout/combo/${slug}`);
  const b = await trySafe(serverApi<{ owned: string[] }>(`/bundles/${encodeURIComponent(slug)}`));
  if (!b) redirect('/search');
  return <CheckoutForm selection={{ bundleSlug: slug }} email={me.email} demo={process.env.DEMO_MODE === 'on'} back={{ href: `/combo/${slug}`, label: 'Quay lại combo' }} />;
}
