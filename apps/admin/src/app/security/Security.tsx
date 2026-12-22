'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { LogoMark } from '@/components/Logo';
import type { MfaStatus } from '@/lib/server';

/**
 * Bật xác thực hai lớp (TOTP) hoặc nhập mã cho phiên đang mở.
 * Bắt buộc với nhân viên khi chạy thật: chưa xong bước này thì mọi trang quản trị đều chuyển về đây.
 */
export function Security({ email, mfa, home }: { email: string; mfa: MfaStatus; home: string }) {
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const begin = () => run(async () => setSetup(await api('/auth/totp/setup', { body: {} })));
  const enable = () => run(async () => { await api('/auth/totp/enable', { body: { code } }); window.location.href = home; });
  const verify = () => run(async () => { await api('/auth/totp/verify', { body: { code } }); window.location.href = home; });
  // Phiên mở bằng đăng nhập một lần: sang máy chủ SSO đăng xuất luôn phiên bên đó, rồi quay về trang đăng nhập
  const logout = async () => { const r = await api<{ ssoLogoutUrl?: string }>('/auth/logout', { method: 'POST', body: { app: 'admin' } }); window.location.href = r?.ssoLogoutUrl ?? '/login'; };
  const codeField = (
    <div className="field"><label className="label" htmlFor="otp">Mã 6 số trong ứng dụng</label>
      <input id="otp" className="input" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} /></div>
  );
  return (
    <div className="login-wrap">
      <div className="login-card stack-lg" style={{ maxWidth: 520 }}>
        <div className="row"><LogoMark /><div><b>Học Viện LMS</b><div className="small muted">Trang quản trị</div></div></div>
        <div className="card card-pad">
          <h1 style={{ fontSize: 22 }}>Xác thực hai lớp</h1>
          <p className="muted small" style={{ margin: '6px 0 16px' }}>Tài khoản {email}. Mỗi lần đăng nhập, ngoài mật khẩu bạn nhập thêm mã 6 số từ ứng dụng xác thực trên điện thoại (Google Authenticator, Microsoft Authenticator, 1Password...).</p>
          {err && <div className="notice notice-bad" style={{ marginBottom: 16 }} role="alert">{err}</div>}
          {mfa.enabled && mfa.verified && (
            <><div className="notice notice-ok" role="status">Đã bật. Mất hoặc đổi điện thoại thì nhờ một quản trị khác đặt lại ở mục Người dùng.</div>
              <p style={{ marginTop: 16 }}><a className="btn" href={home}>Về trang quản trị</a></p></>
          )}
          {mfa.enabled && !mfa.verified && (
            <form onSubmit={(e) => { e.preventDefault(); void verify(); }}>
              <p className="small" style={{ marginBottom: 12 }}>Nhập mã để tiếp tục phiên đăng nhập này.</p>
              {codeField}
              <button className="btn btn-block" disabled={busy}>Xác nhận</button>
            </form>
          )}
          {!mfa.enabled && !setup && (
            <>
              {mfa.required && <div className="notice notice-warn" style={{ marginBottom: 16 }}>Tài khoản nhân viên phải bật xác thực hai lớp trước khi dùng trang quản trị.</div>}
              <button className="btn btn-block" disabled={busy} onClick={() => void begin()}>Bật xác thực hai lớp</button>
            </>
          )}
          {!mfa.enabled && setup && (
            <form onSubmit={(e) => { e.preventDefault(); void enable(); }} className="stack">
              <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
                <li>Mở ứng dụng xác thực, chọn thêm tài khoản, quét mã QR dưới đây.</li>
                <li>Không quét được thì nhập khóa bằng tay.</li>
                <li>Nhập mã 6 số ứng dụng hiện ra để hoàn tất. Mã QR dùng được trong 10 phút.</li>
              </ol>
              <img src={setup.qrDataUrl} width={220} height={220} alt="Mã QR để thêm tài khoản vào ứng dụng xác thực" />
              <div className="small">Khóa nhập tay: <code className="num" style={{ wordBreak: 'break-all' }}>{setup.secret}</code></div>
              {codeField}
              <button className="btn btn-block" disabled={busy}>Hoàn tất</button>
            </form>
          )}
        </div>
        <p className="small muted" style={{ textAlign: 'center' }}><button className="btn btn-text btn-sm" onClick={() => void logout()}>Đăng xuất</button></p>
      </div>
    </div>
  );
}
