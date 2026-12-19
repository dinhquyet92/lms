'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, date } from '@/lib/api';
import { useMe } from '@/lib/me';
import { ErrorBox } from '@/components/ui';

export default function Activate() {
  const { me, loaded } = useMe();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (loaded && !me) router.replace('/login?next=/activate'); }, [loaded, me, router]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { setOk(await api('/activate', { body: { code } })); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="narrow">
      <div className="card">
        <h1>Nhập mã kích hoạt</h1>
        <p className="sub">Mã do đơn vị hoặc công ty của bạn phát, dạng XXXX-XXXX-XXXX-XXXX.</p>
        {ok ? (
          <>
            <div className="alert ok">Kích hoạt thành công trong dự án <b>{ok.project}</b>, học đến ngày {date(ok.endsAt)}.</div>
            <div className="stack">{ok.courses.map((c: any) => <Link key={c.slug} href={`/learn/${c.slug}`} className="btn gray block">{c.title} →</Link>)}</div>
          </>
        ) : (
          <form onSubmit={submit}>
            <ErrorBox error={err} />
            <div className="field"><label>Mã kích hoạt</label>
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCD-EFGH-JKLM-2028" style={{ fontFamily: 'monospace', fontSize: 17, letterSpacing: '.05em' }} />
              <div className="hint">Mã thử: ABCD-EFGH-JKLM-2028 hoặc ABCD-EFGH-JKLM-2029. Mỗi mã dùng một lần.</div></div>
            <button className="btn block lg" disabled={busy || code.length < 12}>Kích hoạt</button>
          </form>
        )}
      </div>
    </div>
  );
}
