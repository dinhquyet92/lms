import { redirect } from 'next/navigation';
import { ActivateForm } from '@/components/SmallForms';
import { getMe } from '@/lib/server';

// Đọc DEMO_MODE lúc chạy, không ghi cứng vào bản build
export const dynamic = 'force-dynamic';

export const metadata = { title: 'Nhập mã kích hoạt' };
export default async function Activate() {
  if (!(await getMe())) redirect('/login?next=/activate');
  return <ActivateForm demo={process.env.DEMO_MODE === 'on'} />;
}
