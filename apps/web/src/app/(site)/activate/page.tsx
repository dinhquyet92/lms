import { redirect } from 'next/navigation';
import { ActivateForm } from '@/components/SmallForms';
import { getMe } from '@/lib/server';

export const metadata = { title: 'Nhập mã kích hoạt' };
export default async function Activate() {
  if (!(await getMe())) redirect('/login?next=/activate');
  return <ActivateForm />;
}
