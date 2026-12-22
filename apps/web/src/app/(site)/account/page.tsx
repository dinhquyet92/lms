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
      {mfa?.ssoLinked && (
        <div className="card card-pad" style={{ marginTop: 24 }} data-sso="linked">
          <h3>Đăng nhập một lần</h3>
          <p className="muted" style={{ marginTop: 8 }}>
            Tài khoản này đã gắn với tài khoản đăng nhập một lần (SSO) của đơn vị. Bấm nút đăng nhập một lần ở trang đăng nhập để vào học, không cần mật khẩu riêng.
            Đổi mật khẩu SSO ở trang tài khoản của máy chủ đăng nhập một lần.
          </p>
        </div>
      )}
      {mfa?.hasPassword === false
        ? <div className="card card-pad" style={{ marginTop: 24 }}><h3>Mật khẩu</h3><p className="muted" style={{ marginTop: 8 }}>Tài khoản chưa có mật khẩu riêng trên trang học. Muốn đăng nhập bằng email và mật khẩu, hãy dùng Quên mật khẩu ở trang đăng nhập để đặt mật khẩu.</p></div>
        : <ChangePassword />}
      <AccountActions sessions={sessions} deleteRequest={del} />
    </div>
  );
}
