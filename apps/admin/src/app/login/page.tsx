import { redirect } from 'next/navigation';
import { getMe, SITE_URL, STAFF } from '@/lib/server';
import { LoginForm } from './LoginForm';

export const metadata = { title: 'Đăng nhập' };

export default async function Login() {
  const me = await getMe();
  if (me && STAFF.includes(me.role as any)) redirect('/');
  return <LoginForm learner={me ? me.email : null} siteUrl={SITE_URL} />;
}
