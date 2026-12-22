'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

const DEMO = [
  ['hocvien@demo.vn', 'Người học', 'Trần Thu Hà'], ['admin@demo.vn', 'Quản trị', 'vào trang quản trị'],
  ['ketoan@demo.vn', 'Kế toán', 'xác nhận chuyển khoản, đối soát'], ['giangvien@demo.vn', 'Giảng viên', 'soạn khóa học'], ['quanly@abc.vn', 'Quản lý đơn vị ABC', 'xem báo cáo dự án'],
];
/** Chỉ quay lại trang cùng nguồn: chặn //trang-la, /\trang-la (trình duyệt hiểu là trang khác) và mọi địa chỉ tuyệt đối. */
export function safeNext(n: string | null): string | null {
  if (!n || !n.startsWith('/') || n.startsWith('//') || n.includes('\\')) return null;
  try {
    const u = new URL(n, window.location.origin);
    return u.origin === window.location.origin ? u.pathname + u.search + u.hash : null;
  } catch { return null; }
}

/** Câu báo khi đăng nhập một lần (SSO) không thành, theo mã ?sso_error= do API đưa về. */
export const SSO_ERRORS: Record<string, string> = {
  state: 'Phiên đăng nhập một lần đã hết hạn hoặc được mở từ trình duyệt khác. Hãy bấm nút đăng nhập một lần lại.',
  denied: 'Bạn đã hủy đăng nhập ở trang đăng nhập một lần.',
  idp: 'Máy chủ đăng nhập một lần đang không trả lời đúng. Hãy thử lại sau ít phút hoặc đăng nhập bằng email và mật khẩu.',
  no_email: 'Tài khoản đăng nhập một lần chưa có email đã xác minh, nên chưa gắn được với tài khoản học. Hãy nhờ bộ phận quản lý tài khoản bổ sung email.',
  no_account: 'Tài khoản đăng nhập một lần này chưa có tài khoản học tương ứng. Hãy liên hệ đơn vị để được cấp quyền.',
  conflict: 'Email này đã gắn với một tài khoản đăng nhập một lần khác. Hãy liên hệ quản trị để kiểm tra.',
  disabled: 'Tài khoản học gắn với tài khoản này đã bị xóa.',
  learner: 'Tài khoản này là tài khoản học viên.',
};

const safeNextParam = (n: string | null) => {
  if (!n || !n.startsWith('/') || n.startsWith('//') || n.includes('\\')) return '';
  return `&next=${encodeURIComponent(n)}`;
};

export function AuthForm({ mode, adminUrl, demo = false, sso = null }: { mode: 'login' | 'register'; adminUrl: string; demo?: boolean; sso?: { label: string } | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [f, setF] = useState({ email: '', fullName: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Tài khoản đã bật xác thực hai lớp: bước 2 nhập mã từ ứng dụng xác thực
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  // Đăng ký xong: không đăng nhập ngay, chờ người dùng mở liên kết xác minh trong email
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Đăng nhập một lần xong mà tài khoản đã bật xác thực hai lớp: API đưa vé bước 2 sau dấu # (#mfa=...)
  useEffect(() => {
    const m = /^#mfa=([\w-]+)$/.exec(window.location.hash);
    if (m) { setTicket(m[1]); history.replaceState(null, '', window.location.pathname + window.location.search); }
  }, []);
  const ssoErr = sp.get('sso_error');
  const ssoHref = `/api/auth/sso/start?app=web${safeNextParam(sp.get('next'))}`;
  const done = (r: { role?: string }) => {
    const next = safeNext(sp.get('next'));
    if (!next && r.role && r.role !== 'LEARNER') { window.location.href = adminUrl; return; }
    router.push(next ?? '/my-learning'); router.refresh();
  };
  const submit = async (data = f) => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ role?: string; mfa?: string; ticket?: string; checkEmail?: boolean }>(`/auth/${mode}`, { body: mode === 'login' ? { email: data.email, password: data.password } : data });
      if (r.mfa && r.ticket) { setTicket(r.ticket); setBusy(false); return; }
      if (r.checkEmail) { setSentTo(data.email.trim()); setBusy(false); return; }
      done(r);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  const submitCode = async () => {
    setBusy(true); setErr(null);
    try { done(await api<{ role?: string }>('/auth/login/totp', { body: { ticket, code } })); }
    catch (e: any) { setErr(e.message); setBusy(false); if (/đăng nhập lại|hết hạn/.test(e.message)) { setTicket(null); setCode(''); } }
  };
  const q = sp.toString() ? `?${sp}` : '';
  if (sentTo) return (
    <div className="auth-wrap">
      <div className="auth-card card card-pad">
        <h1 style={{ fontSize: 26 }}>Kiểm tra hộp thư của bạn</h1>
        <div className="notice notice-ok" style={{ margin: '16px 0' }} role="status">
          Chúng tôi đã gửi thư tới {sentTo}. Mở liên kết trong thư để xác minh email và vào học. Không thấy thư thì xem cả mục thư rác.
        </div>
        <p className="small muted">Nếu email này đã có tài khoản, thư sẽ hướng dẫn bạn đăng nhập hoặc đặt lại mật khẩu.</p>
        <p className="small" style={{ marginTop: 16 }}><Link href={`/login${q}`}>Đã xác minh? Đăng nhập</Link></p>
      </div>
    </div>
  );
  return (
    <div className="auth-wrap">
      <div className="auth-card stack-lg">
        <div className="card card-pad">
          <h1 style={{ fontSize: 26 }}>{mode === 'login' ? 'Chào mừng bạn trở lại' : 'Tạo tài khoản miễn phí'}</h1>
          <p className="muted" style={{ margin: '6px 0 20px' }}>{mode === 'login' ? 'Đăng nhập để tiếp tục học.' : 'Đăng ký, mở liên kết xác minh trong email, rồi học thử các khóa miễn phí.'}</p>
          {err && <div className="notice notice-bad" style={{ marginBottom: 16 }} role="alert">{err}</div>}
          {!err && ssoErr && !ticket && <div className="notice notice-bad" style={{ marginBottom: 16 }} role="alert">{SSO_ERRORS[ssoErr] ?? SSO_ERRORS.idp}</div>}
          {sp.get('done') === 'reset' && !err && <div className="notice notice-ok" style={{ marginBottom: 16 }}>Đã đặt mật khẩu mới. Hãy đăng nhập lại.</div>}
          {ticket ? (
            <form onSubmit={(e) => { e.preventDefault(); void submitCode(); }}>
              <div className="field"><label className="label" htmlFor="otp">Mã xác thực 6 số</label>
                <input id="otp" className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
                <div className="hint">Mở ứng dụng xác thực trên điện thoại (Google Authenticator, Microsoft Authenticator...) và nhập mã đang hiện.</div></div>
              <button className="btn btn-lg btn-block" disabled={busy}>{busy ? <span className="spinner" /> : 'Xác nhận'}</button>
            </form>
          ) : (<>
          {mode === 'login' && sso && <>
            <a className="btn btn-secondary btn-lg btn-block" href={ssoHref} data-sso="start">{sso.label}</a>
            <div className="auth-or" role="separator"><span>hoặc đăng nhập bằng email</span></div>
          </>}
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            {mode === 'register' && <div className="field"><label className="label" htmlFor="fn">Họ và tên</label><input id="fn" className="input" required autoComplete="name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></div>}
            <div className="field"><label className="label" htmlFor="em">Email</label><input id="em" className="input" type="email" required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <div className="field"><label className="label" htmlFor="pw">Mật khẩu</label><input id="pw" className="input" type="password" required minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
              {mode === 'register' && <div className="hint">Ít nhất 8 ký tự</div>}</div>
            <button className="btn btn-lg btn-block" disabled={busy}>{busy ? <span className="spinner" /> : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</button>
            {mode === 'login' && <p className="small" style={{ marginTop: 12, textAlign: 'right' }}><Link href="/forgot">Quên mật khẩu?</Link></p>}
          </form>
          </>)}
          <p className="small muted" style={{ marginTop: 16, textAlign: 'center' }}>
            {mode === 'login' ? <>Chưa có tài khoản? <Link href={`/register${q}`}>Đăng ký</Link></> : <>Đã có tài khoản? <Link href={`/login${q}`}>Đăng nhập</Link></>}
          </p>
        </div>
        {/* Tài khoản mẫu chỉ hiện khi DEMO_MODE=on */}
        {mode === 'login' && demo && (
          <div className="card card-pad demo-users">
            <h4 style={{ marginBottom: 4 }}>Tài khoản mẫu của bản demo</h4>
            <p className="small muted" style={{ marginBottom: 12 }}>Mật khẩu chung Demo@1234</p>
            {DEMO.map(([email, role, what]) => (
              <button key={email} disabled={busy} onClick={() => submit({ email, password: 'Demo@1234', fullName: '' })}>
                <span><span className="strong">{role}</span><br /><span className="small muted">{email}</span></span><span className="small muted">{what}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
