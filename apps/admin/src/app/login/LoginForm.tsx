'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { LogoMark } from '@/components/Logo';

const DEMO = [
  ['admin@demo.vn', 'Quản trị', 'toàn quyền'], ['giangvien@demo.vn', 'Giảng viên', 'soạn khóa học, trả lời hỏi đáp'],
  ['ketoan@demo.vn', 'Kế toán', 'đơn hàng, đối soát, hóa đơn'], ['quanly@abc.vn', 'Quản lý đơn vị ABC', 'báo cáo dự án của đơn vị'],
];

export function LoginForm({ learner, siteUrl, demo = false }: { learner: string | null; siteUrl: string; demo?: boolean }) {
  const [f, setF] = useState({ email: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Bước 2 khi tài khoản đã bật xác thực hai lớp
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const go = (r: { role: string }) => {
    if (r.role === 'LEARNER') { setErr('Tài khoản này là tài khoản học viên, không vào được trang quản trị.'); setBusy(false); return; }
    window.location.href = r.role === 'ORG_MANAGER' ? '/projects' : '/';
  };
  const submit = async (d = f) => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ role: string; mfa?: string; ticket?: string }>('/auth/login', { body: d });
      if (r.mfa && r.ticket) { setTicket(r.ticket); setBusy(false); return; }
      go(r);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  const submitCode = async () => {
    setBusy(true); setErr(null);
    try { go(await api<{ role: string }>('/auth/login/totp', { body: { ticket, code } })); }
    catch (e: any) { setErr(e.message); setBusy(false); if (/đăng nhập lại|hết hạn/.test(e.message)) { setTicket(null); setCode(''); } }
  };
  return (
    <div className="login-wrap">
      <div className="login-card stack-lg">
        <div className="row"><LogoMark /><div><b>Học Viện LMS</b><div className="small muted">Trang quản trị</div></div></div>
        <div className="card card-pad">
          <h2>Đăng nhập quản trị</h2>
          <p className="muted small" style={{ margin: '6px 0 20px' }}>Dành cho quản trị viên, giảng viên, kế toán và quản lý đơn vị.</p>
          {learner && <div className="notice notice-warn" style={{ marginBottom: 16 }}>Bạn đang đăng nhập bằng tài khoản học viên {learner}. Hãy đăng nhập bằng tài khoản quản trị.</div>}
          {err && <div className="notice notice-bad" style={{ marginBottom: 16 }} role="alert">{err}</div>}
          {ticket ? (
            <form onSubmit={(e) => { e.preventDefault(); void submitCode(); }}>
              <div className="field"><label className="label" htmlFor="otp">Mã xác thực 6 số</label>
                <input id="otp" className="input" inputMode="numeric" autoComplete="one-time-code" required autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
                <div className="hint">Mở ứng dụng xác thực trên điện thoại và nhập mã đang hiện. Mất điện thoại thì nhờ một quản trị khác đặt lại.</div></div>
              <button className="btn btn-lg btn-block" disabled={busy}>{busy ? <span className="spinner" /> : 'Xác nhận'}</button>
            </form>
          ) : (
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <div className="field"><label className="label" htmlFor="em">Email</label><input id="em" className="input" type="email" required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <div className="field"><label className="label" htmlFor="pw">Mật khẩu</label><input id="pw" className="input" type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
            <button className="btn btn-lg btn-block" disabled={busy}>{busy ? <span className="spinner" /> : 'Đăng nhập'}</button>
            <p className="small" style={{ marginTop: 12, textAlign: 'right' }}><a href={`${siteUrl}/forgot`}>Quên mật khẩu?</a></p>
          </form>
          )}
        </div>
        {/* Tài khoản mẫu chỉ hiện khi DEMO_MODE=on */}
        {demo && <div className="card card-pad demo-users">
          <h4>Tài khoản mẫu của bản demo</h4>
          <p className="small muted">Mật khẩu chung Demo@1234</p>
          {DEMO.map(([email, role, what]) => (
            <button key={email} disabled={busy} onClick={() => submit({ email, password: 'Demo@1234' })}>
              <span><span className="strong">{role}</span><br /><span className="small muted">{email}</span></span><span className="small muted right">{what}</span>
            </button>
          ))}
        </div>}
        <p className="small muted" style={{ textAlign: 'center' }}><a href={siteUrl}>Về trang học viên</a></p>
      </div>
    </div>
  );
}
