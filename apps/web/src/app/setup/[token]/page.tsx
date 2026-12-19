'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from '@/lib/me';
import { ErrorBox, Loading } from '@/components/ui';

export default function Setup() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { refresh } = useMe();
  const [info, setInfo] = useState<any>(null);
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api(`/auth/setup/${token}`).then(setInfo).catch((e) => setErr(e.message)); }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/auth/setup/${token}`, { body: { password: pw } }); await refresh(); router.push('/me'); } catch (e: any) { setErr(e.message); }
  };
  if (err && !info) return <div className="narrow"><ErrorBox error={err} /></div>;
  if (!info) return <Loading />;
  return (
    <div className="narrow"><div className="card">
      <h1>Đặt mật khẩu</h1>
      <p className="sub">Xin chào {info.fullName}. Đơn vị của bạn đã tạo tài khoản {info.email}. Đặt mật khẩu để vào học.</p>
      <ErrorBox error={err} />
      <form onSubmit={submit}>
        <div className="field"><label>Mật khẩu mới</label><input type="password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} /></div>
        <button className="btn block lg">Lưu và vào học</button>
      </form>
    </div></div>
  );
}
