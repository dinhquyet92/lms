import { redirect } from 'next/navigation';
import { getMe, SITE_URL, STAFF } from '@/lib/server';
import { LoginForm } from './LoginForm';

// Đọc DEMO_MODE lúc chạy, không ghi cứng vào bản build
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Đăng nhập' };

export default async function Login() {
  const me = await getMe();
  if (me && STAFF.includes(me.role as any)) redirect('/');
  return <LoginForm learner={me ? me.email : null} siteUrl={SITE_URL} demo={process.env.DEMO_MODE === 'on'} />;
}
