import { notFound } from 'next/navigation';
import { InviteAccept } from '@/components/SmallForms';
import { getMe, serverApi, trySafe } from '@/lib/server';

export const metadata = { title: 'Lời mời tham gia khóa học' };
export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [inv, me] = await Promise.all([trySafe(serverApi(`/invites/${encodeURIComponent(token)}`)), getMe()]);
  if (!inv) notFound();
  return <InviteAccept token={token} inv={inv} me={me} />;
}
