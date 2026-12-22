import { redirect } from 'next/navigation';
import { CheckoutForm } from '@/components/CheckoutForm';
import { getMe, serverApi, trySafe } from '@/lib/server';

// Đọc DEMO_MODE lúc chạy, không ghi cứng vào bản build
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Thanh toán' };

export default async function Checkout({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const me = await getMe();
  if (!me) redirect(`/login?next=/checkout/${slug}`);
  const course = await trySafe(serverApi(`/courses/${encodeURIComponent(slug)}`));
  if (!course) redirect('/search');
  if (course.hasAccess) redirect(`/learn/${slug}`);
  return <CheckoutForm selection={{ courseSlug: slug }} course={course} email={me.email} demo={process.env.DEMO_MODE === 'on'} />;
}
