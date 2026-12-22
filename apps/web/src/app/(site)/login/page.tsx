import { Suspense } from 'react';
import { AuthForm } from '@/components/AuthForm';
import { ADMIN_URL, ssoInfo } from '@/lib/server';

// Đọc DEMO_MODE và ADMIN_URL lúc chạy, không ghi cứng vào bản build
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Đăng nhập' };
export default async function Page() {
  const sso = await ssoInfo();
  return <Suspense><AuthForm mode="login" adminUrl={ADMIN_URL} demo={process.env.DEMO_MODE === 'on'} sso={sso} /></Suspense>;
}
