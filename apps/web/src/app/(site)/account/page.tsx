import { redirect } from 'next/navigation';
import { ROLE_LABEL } from '@lms/ui/format';
import { AccountActions } from '@/components/AccountActions';
import { ChangePassword, VerifyBanner } from '@/components/SecurityForms';
import { getSession, serverApi } from '@/lib/server';

export const metadata = { title: 'Tài khoản và bảo mật' };

export default async function Account() {
  const { user: me, mfa } = await getSession();
  if (!me) redirect('/login?next=/account');
  const [sessions, del] = await Promise.all([serverApi<any[]>('/me/sessions'), serverApi<any>('/me/delete-request')]);
  return (
    <div className="container-sm" style={{ padding: '32px 24px 64px' }}>
      <h1 style={{ fontSize: 28 }}>Tài khoản và bảo mật</h1>
      <div className="card card-pad" style={{ marginTop: 24 }}>
        <h3>Hồ sơ</h3>
        <dl className="kv" style={{ marginTop: 12 }}><dt>Họ tên</dt><dd>{me.fullName}</dd><dt>Email</dt><dd>{me.email}</dd><dt>Vai trò</dt><dd>{ROLE_LABEL[me.role]}</dd></dl>
      </div>
      {mfa && !mfa.emailVerified && <VerifyBanner />}
      <ChangePassword />
      <AccountActions sessions={sessions} deleteRequest={del} />
    </div>
  );
}
