import { Suspense } from 'react';
import { AuthForm } from '@/components/AuthForm';
import { ADMIN_URL } from '@/lib/server';

// Đọc DEMO_MODE và ADMIN_URL lúc chạy, không ghi cứng vào bản build
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Đăng ký' };
export default function Page() {
  return <Suspense><AuthForm mode="register" adminUrl={ADMIN_URL} demo={process.env.DEMO_MODE === 'on'} /></Suspense>;
}
