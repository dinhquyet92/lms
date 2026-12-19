import { Suspense } from 'react';
import { AuthForm } from '@/components/AuthForm';
import { ADMIN_URL } from '@/lib/server';

export const metadata = { title: 'Đăng ký' };
export default function Page() {
  return <Suspense><AuthForm mode="register" adminUrl={ADMIN_URL} /></Suspense>;
}
