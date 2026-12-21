'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CircleCheck, KeyRound, Mail } from 'lucide-react';
import { date } from '@lms/ui/format';
import { api } from '@/lib/api';

export function ActivateForm({ demo = false }: { demo?: boolean }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setErr(null);
    try { setOk(await api('/activate', { body: { code } })); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="auth-wrap"><div className="auth-card card card-pad">
      {ok ? (
        <div className="stack">
          <CircleCheck size={40} color="var(--ok)" />
          <h1 style={{ fontSize: 24 }}>Đã kích hoạt</h1>
          <p className="sub">Bạn được học trong dự án <b>{ok.project}</b> đến ngày {date(ok.endsAt)}.</p>
          {ok.courses.map((c: any) => <Link key={c.slug} href={`/learn/${c.slug}`} className="btn btn-ghost btn-block" style={{ justifyContent: 'space-between' }}>{c.title}<span>Vào học</span></Link>)}
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <KeyRound size={32} color="var(--brand)" />
          <h1 style={{ fontSize: 24, marginTop: 12 }}>Nhập mã kích hoạt</h1>
          <p className="muted" style={{ margin: '6px 0 20px' }}>Mã do công ty hoặc đơn vị đào tạo của bạn phát, gồm 16 ký tự.</p>
          {err && <div className="notice notice-bad" style={{ marginBottom: 16 }}>{err}</div>}
          <div className="field"><label className="label" htmlFor="code">Mã kích hoạt</label>
            <input id="code" className="input" style={{ fontSize: 18, letterSpacing: '.08em', textTransform: 'uppercase', fontFamily: 'ui-monospace, Menlo, monospace' }} placeholder="XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
            <div className="hint">{demo ? 'Bản demo: thử ABCD-EFGH-JKLM-2028. ' : ''}Mỗi mã dùng một lần.</div></div>
          <button className="btn btn-lg btn-block" disabled={busy || code.replace(/[^a-z0-9]/gi, '').length < 12}>Kích hoạt</button>
        </form>
      )}
    </div></div>
  );
}

export function InviteAccept({ token, inv, me }: { token: string; inv: any; me: { email: string } | null }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const accept = async () => {
    try { await api(`/invites/${token}/accept`, { method: 'POST' }); router.push('/my-learning'); router.refresh(); } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="auth-wrap"><div className="auth-card card card-pad stack">
      <Mail size={32} color="var(--brand)" />
      <h1 style={{ fontSize: 24 }}>Bạn được mời học</h1>
      <p className="sub"><b>{inv.org}</b> mời <b>{inv.email}</b> tham gia chương trình <b>{inv.project}</b>, học đến ngày {date(inv.endsAt)}.</p>
      <ul className="bullets">{inv.courses.map((c: string) => <li key={c}>{c}</li>)}</ul>
      {err && <div className="notice notice-bad">{err}</div>}
      {me ? (
        me.email === inv.email ? <button className="btn btn-lg btn-block" onClick={accept}>Nhận lời mời</button>
          : <div className="notice notice-warn">Bạn đang đăng nhập bằng {me.email}. Lời mời này dành cho {inv.email}, hãy đăng xuất rồi đăng nhập bằng email đó.</div>
      ) : (
        <>
          <Link className="btn btn-lg btn-block" href={`/register?next=/invite/${token}`}>Tạo tài khoản với {inv.email}</Link>
          <Link className="btn btn-lg btn-ghost btn-block" href={`/login?next=/invite/${token}`}>Tôi đã có tài khoản</Link>
        </>
      )}
    </div></div>
  );
}

export function SetupPassword({ token, info }: { token: string; info: { email: string; fullName: string } }) {
  const router = useRouter();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    try {
      const r = await api<{ mfa?: string }>(`/auth/setup/${token}`, { body: { password: pw } });
      // Tài khoản có xác thực hai lớp: đăng nhập lại để nhập mã
      if (r.mfa) { router.push('/login?done=reset'); return; }
      router.push('/my-learning'); router.refresh();
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="auth-wrap"><form className="auth-card card card-pad" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h1 style={{ fontSize: 24 }}>Đặt mật khẩu</h1>
      <p className="sub" style={{ margin: '8px 0 20px' }}>Xin chào {info.fullName}. Đặt mật khẩu cho tài khoản {info.email}. Sau khi lưu, tài khoản sẽ được đăng xuất khỏi các thiết bị khác.</p>
      {err && <div className="notice notice-bad" style={{ marginBottom: 16 }}>{err}</div>}
      <div className="field"><label className="label" htmlFor="pw">Mật khẩu mới</label><input id="pw" className="input" type="password" minLength={8} required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /><div className="hint">Ít nhất 8 ký tự</div></div>
      <button className="btn btn-lg btn-block">Lưu và vào học</button>
    </form></div>
  );
}
