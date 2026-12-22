'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

/** Quên mật khẩu: luôn báo cùng một câu để không lộ email nào có tài khoản. */
export function ForgotForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true); setErr(null);
    try { await api('/auth/password/forgot', { body: { email } }); setSent(true); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap"><div className="auth-card card card-pad">
      <h1 style={{ fontSize: 24 }}>Quên mật khẩu</h1>
      {sent ? (
        <div className="notice notice-ok" style={{ marginTop: 16 }} role="status">Nếu email {email} có tài khoản, chúng tôi đã gửi liên kết đặt lại mật khẩu. Liên kết dùng được trong 1 giờ. Hãy kiểm tra cả thư rác.</div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="sub" style={{ margin: '8px 0 20px' }}>Nhập email đăng ký, chúng tôi gửi liên kết để bạn đặt mật khẩu mới.</p>
          {err && <div className="notice notice-bad" style={{ marginBottom: 16 }} role="alert">{err}</div>}
          <div className="field"><label className="label" htmlFor="em">Email</label><input id="em" className="input" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <button className="btn btn-lg btn-block" disabled={busy}>{busy ? <span className="spinner" /> : 'Gửi liên kết'}</button>
        </form>
      )}
      <p className="small muted" style={{ marginTop: 16, textAlign: 'center' }}><Link href="/login">Quay lại đăng nhập</Link></p>
    </div></div>
  );
}

/** Xác minh email: người dùng bấm nút (không tự gửi khi mở trang, vì trình quét thư có thể tự mở liên kết). Xác minh xong là đăng nhập luôn. */
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [signedIn, setSignedIn] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setState('busy'); setErr(null);
    try {
      const r = await api<{ signedIn?: boolean }>(`/auth/verify-email/${encodeURIComponent(token)}`, { body: {} });
      setSignedIn(!!r.signedIn); setState('done');
    } catch (e: any) { setErr(e.message); setState('idle'); }
  };
  return (
    <div className="auth-wrap"><div className="auth-card card card-pad">
      <h1 style={{ fontSize: 24 }}>Xác minh email</h1>
      {state === 'done' ? (
        signedIn
          ? <><div className="notice notice-ok" style={{ margin: '16px 0' }} role="status">Email đã được xác minh, bạn đã đăng nhập.</div><a className="btn btn-block" href="/my-learning">Vào học</a></>
          : <><div className="notice notice-ok" style={{ margin: '16px 0' }} role="status">Email đã được xác minh. Hãy đăng nhập để vào học.</div><Link className="btn btn-block" href="/login">Đăng nhập</Link></>
      ) : (
        <>
          <p className="sub" style={{ margin: '8px 0 20px' }}>Bấm nút dưới đây để xác nhận email này là của bạn.</p>
          {err && <div className="notice notice-bad" style={{ marginBottom: 16 }} role="alert">{err}</div>}
          <button className="btn btn-lg btn-block" disabled={state === 'busy'} onClick={() => void submit()}>{state === 'busy' ? <span className="spinner" /> : 'Xác minh email'}</button>
        </>
      )}
    </div></div>
  );
}

/** Nhắc xác minh email trên trang tài khoản, kèm nút gửi lại. */
export function VerifyBanner() {
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const resend = async () => {
    try { await api('/auth/verify-email-resend', { body: {} }); setSent(true); } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="notice notice-warn" style={{ marginTop: 24 }} role="status">
      Email của bạn chưa được xác minh. Hãy mở liên kết trong email chúng tôi đã gửi khi bạn đăng ký.{' '}
      {sent ? 'Đã gửi lại email xác minh.' : <button className="btn btn-sm btn-ghost" onClick={() => void resend()}>Gửi lại email</button>}
      {err && <div>{err}</div>}
    </div>
  );
}

/** Đổi mật khẩu khi đang đăng nhập; các thiết bị khác bị đăng xuất. */
export function ChangePassword() {
  const router = useRouter();
  const [f, setF] = useState({ current: '', password: '', confirm: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (f.password !== f.confirm) { setMsg({ ok: false, text: 'Hai lần nhập mật khẩu mới không khớp' }); return; }
    setBusy(true); setMsg(null);
    try {
      await api('/auth/password/change', { body: { current: f.current, password: f.password } });
      setF({ current: '', password: '', confirm: '' });
      setMsg({ ok: true, text: 'Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.' });
      router.refresh();
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  return (
    <form className="card card-pad" style={{ marginTop: 24 }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h3>Đổi mật khẩu</h3>
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} style={{ margin: '12px 0' }} role={msg.ok ? 'status' : 'alert'}>{msg.text}</div>}
      <div className="field" style={{ marginTop: 12 }}><label className="label" htmlFor="cpw">Mật khẩu hiện tại</label><input id="cpw" className="input" type="password" required autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></div>
      <div className="field"><label className="label" htmlFor="npw">Mật khẩu mới</label><input id="npw" className="input" type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><div className="hint">Ít nhất 8 ký tự</div></div>
      <div className="field"><label className="label" htmlFor="npw2">Nhập lại mật khẩu mới</label><input id="npw2" className="input" type="password" required minLength={8} autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></div>
      <button className="btn" disabled={busy}>{busy ? <span className="spinner" /> : 'Đổi mật khẩu'}</button>
    </form>
  );
}
