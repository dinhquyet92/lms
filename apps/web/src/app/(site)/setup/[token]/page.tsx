import { notFound } from 'next/navigation';
import { SetupPassword } from '@/components/SmallForms';
import { serverApi, trySafe } from '@/lib/server';

export const metadata = { title: 'Đặt mật khẩu' };
export default async function Setup({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await trySafe(serverApi(`/auth/setup/${encodeURIComponent(token)}`)).catch(() => null);
  if (!info) notFound();
  return <SetupPassword token={token} info={info} />;
}
