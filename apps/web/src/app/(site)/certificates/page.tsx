import { redirect } from 'next/navigation';

export const metadata = { title: 'Xác minh chứng chỉ' };

async function go(form: FormData) {
  'use server';
  const code = String(form.get('code') ?? '').trim().toUpperCase();
  if (code) redirect(`/certificates/${encodeURIComponent(code)}`);
}

export default function VerifyPage() {
  return (
    <div className="auth-wrap"><form action={go} className="auth-card card card-pad">
      <h1 style={{ fontSize: 24 }}>Xác minh chứng chỉ</h1>
      <p className="muted" style={{ margin: '6px 0 20px' }}>Nhập mã in trên chứng chỉ, dạng LMS-XXXX-XXXX.</p>
      <div className="field"><label className="label" htmlFor="code">Mã chứng chỉ</label><input id="code" name="code" className="input" required placeholder="LMS-XXXX-XXXX" /></div>
      <button className="btn btn-lg btn-block">Kiểm tra</button>
    </form></div>
  );
}
