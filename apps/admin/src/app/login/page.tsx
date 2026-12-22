import { redirect } from 'next/navigation';
import { getMe, SITE_URL, ssoInfo, STAFF } from '@/lib/server';
import { LoginForm } from './LoginForm';

// Đọc DEMO_MODE lúc chạy, không ghi cứng vào bản build
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Đăng nhập' };

/** Chỉ quay lại trang trong back-office: chặn //trang-la, /\\trang-la và địa chỉ tuyệt đối. */
const safeNext = (n: unknown) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !n.includes('\\') && n !== '/login' ? n : null);

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const me = await getMe();
  if (me && STAFF.includes(me.role as any)) redirect('/');
  const sso = await ssoInfo();
  return <LoginForm learner={me ? me.email : null} siteUrl={SITE_URL} demo={process.env.DEMO_MODE === 'on'} sso={sso} ssoError={sp.sso_error ?? null} next={safeNext(sp.next)} />;
}
