import { VerifyEmail } from '@/components/SecurityForms';

export const metadata = { title: 'Xác minh email', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <VerifyEmail token={token} />;
}
