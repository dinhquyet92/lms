import { redirect } from 'next/navigation';
import { getSession, STAFF } from '@/lib/server';
import { Security } from './Security';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Xác thực hai lớp' };

export default async function Page() {
  const { user, mfa } = await getSession();
  if (!user || !STAFF.includes(user.role as any)) redirect('/login');
  return <Security email={user.email} mfa={mfa ?? { enabled: false, verified: false, required: false, emailVerified: true }} home={user.role === 'ORG_MANAGER' ? '/projects' : '/'} />;
}
