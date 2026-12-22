'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Nút mua combo (trang dựng sẵn): hỏi riêng người xem đã có khóa nào trong combo chưa. */
export function BundleBuy({ slug, courseSlugs }: { slug: string; courseSlugs: string[] }) {
  const [owned, setOwned] = useState<string[] | null>(null);
  const [loggedIn, setLoggedIn] = useState(false);
  useEffect(() => {
    Promise.all(courseSlugs.map((s) => api<{ loggedIn: boolean; hasAccess: boolean }>(`/courses/${encodeURIComponent(s)}/viewer`).then((v) => ({ s, v })).catch(() => null)))
      .then((rs) => { setLoggedIn(rs.some((r) => r?.v.loggedIn)); setOwned(rs.filter((r) => r?.v.hasAccess).map((r) => r!.s)); });
  }, [courseSlugs]);
  if (owned === null) return <button className="btn btn-lg btn-block" disabled><span className="spinner" /></button>;
  if (owned.length === courseSlugs.length) return <Link href="/my-learning" className="btn btn-lg btn-block">Bạn đã có đủ các khóa này</Link>;
  if (owned.length) return <div className="notice notice-warn">Bạn đã có {owned.length} khóa trong combo này. Mua lẻ các khóa còn lại sẽ phù hợp hơn.</div>;
  return <Link href={loggedIn ? `/checkout/combo/${slug}` : `/login?next=/checkout/combo/${slug}`} className="btn btn-lg btn-block">Mua combo</Link>;
}
