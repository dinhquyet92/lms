'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

export function EnrollActions({ slug, mode, hasAccess, loggedIn }: { slug: string; mode: string; hasAccess: boolean; loggedIn: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (hasAccess) return <Link href={`/learn/${slug}`} className="btn btn-lg btn-block">Vào học</Link>;
  if (mode === 'FREE') {
    const go = async () => {
      if (!loggedIn) return router.push(`/register?next=/courses/${slug}`);
      setBusy(true);
      try { await api(`/courses/${slug}/enroll-free`, { method: 'POST' }); router.push(`/learn/${slug}`); }
      catch (e: any) { setErr(e.message); setBusy(false); }
    };
    return (<>{err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}<button className="btn btn-lg btn-block" disabled={busy} onClick={go}>Đăng ký học miễn phí</button></>);
  }
  return <Link href={loggedIn ? `/checkout/${slug}` : `/login?next=/checkout/${slug}`} className="btn btn-lg btn-block">Mua khóa học</Link>;
}
