'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, date } from '@/lib/api';
import { useMe } from '@/lib/me';
import { ErrorBox, Loading } from '@/components/ui';

export default function Invite() {
  const { token } = useParams<{ token: string }>();
  const { me } = useMe();
  const router = useRouter();
  const [inv, setInv] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api(`/invites/${token}`).then(setInv).catch((e) => setErr(e.message)); }, [token]);
  const accept = async () => {
    try { await api(`/invites/${token}/accept`, { method: 'POST' }); router.push('/me'); } catch (e: any) { setErr(e.message); }
  };
  if (err && !inv) return <div className="narrow"><ErrorBox error={err} /></div>;
  if (!inv) return <Loading />;
  return (
    <div className="narrow">
      <div className="card">
        <h1>Lời mời tham gia khóa học</h1>
        <p className="sub"><b>{inv.org}</b> mời <b>{inv.email}</b> tham gia dự án đào tạo <b>{inv.project}</b>, học đến ngày {date(inv.endsAt)}.</p>
        <ul>{inv.courses.map((c: string) => <li key={c}>{c}</li>)}</ul>
        <ErrorBox error={err} />
        {me ? <button className="btn block lg" onClick={accept}>Nhận lời mời</button> : (
          <div className="stack">
            <Link className="btn block lg" href={`/register?next=/invite/${token}`}>Tạo tài khoản với {inv.email}</Link>
            <Link className="btn gray block" href={`/login?next=/invite/${token}`}>Tôi đã có tài khoản</Link>
          </div>
        )}
      </div>
    </div>
  );
}
