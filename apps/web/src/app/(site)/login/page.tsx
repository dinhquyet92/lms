import { Suspense } from 'react';
import { AuthForm } from '@/components/AuthForm';
import { ADMIN_URL } from '@/lib/server';

export const metadata = { title: 'Đăng nhập' };
export default function Page() {
  return <Suspense><AuthForm mode="login" adminUrl={ADMIN_URL} /></Suspense>;
}
