'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, getQuery } from '@/lib/api';
import { useMe } from '@/lib/me';
import { ErrorBox } from './ui';

const DEMO = [
  ['hocvien@demo.vn', 'Người học'], ['admin@demo.vn', 'Quản trị'], ['ketoan@demo.vn', 'Kế toán'], ['quanly@abc.vn', 'Quản lý đơn vị ABC'],
];

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const { refresh } = useMe();
  const [f, setF] = useState({ email: '', fullName: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: React.FormEvent, override?: typeof f) => {
    e?.preventDefault();
    setBusy(true); setErr(null);
    const data = override ?? f;
    try {
      const r = await api<{ role?: string }>(`/auth/${mode}`, { body: mode === 'login' ? { email: data.email, password: data.password } : data });
      await refresh();
      const next = getQuery('next');
      router.push(next && next.startsWith('/') && !next.startsWith('//') ? next : r.role && r.role !== 'LEARNER' ? '/admin' : '/me');
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="narrow">
      <div className="card">
        <h1 style={{ marginBottom: 16 }}>{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</h1>
        <ErrorBox error={err} />
        <form onSubmit={submit}>
          <div className="field"><label>Email</label><input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          {mode === 'register' && <div className="field"><label>Họ tên</label><input required value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></div>}
          <div className="field"><label>Mật khẩu</label><input type="password" required minLength={mode === 'register' ? 8 : 1} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            {mode === 'register' && <div className="hint">Ít nhất 8 ký tự</div>}</div>
          <button className="btn block lg" disabled={busy}>{mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}</button>
        </form>
        <p className="muted small" style={{ marginTop: 14 }}>
          {mode === 'login' ? <>Chưa có tài khoản? <Link href="/register">Đăng ký</Link></> : <>Đã có tài khoản? <Link href="/login">Đăng nhập</Link></>}
        </p>
      </div>
      {mode === 'login' && (
        <div className="card">
          <h3>Tài khoản mẫu (mật khẩu Demo@1234)</h3>
          <div className="stack">
            {DEMO.map(([email, role]) => (
              <div className="spread" key={email}>
                <span className="small"><b>{role}</b><br /><span className="muted">{email}</span></span>
                <button className="btn gray sm" disabled={busy} onClick={() => submit(undefined, { email, password: 'Demo@1234', fullName: '' })}>Đăng nhập</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
