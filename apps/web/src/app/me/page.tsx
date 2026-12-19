'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, date, METHOD_LABEL, ORDER_STATUS, SOURCE_LABEL, vnd } from '@/lib/api';
import { useMe } from '@/lib/me';
import { Bar, Loading, ModeBadge } from '@/components/ui';

export default function MyCourses() {
  const { me, loaded } = useMe();
  const router = useRouter();
  const [cs, setCs] = useState<any[] | null>(null);
  const [orders, setOrders] = useState<any[]>([]);
  useEffect(() => {
    if (!loaded) return;
    if (!me) { router.replace('/login?next=/me'); return; }
    api('/me/courses').then(setCs);
    api('/me/orders').then(setOrders);
  }, [loaded, me, router]);
  if (!cs) return <Loading />;
  return (
    <>
      <div className="spread" style={{ marginBottom: 16 }}>
        <div><h1>Khóa của tôi</h1><p className="muted">Xin chào {me?.fullName}</p></div>
        <Link href="/activate" className="btn gray">Nhập mã kích hoạt</Link>
      </div>
      {cs.length === 0 ? <div className="card empty">Bạn chưa có khóa học nào. <Link href="/">Xem danh mục</Link></div> : (
        <div className="grid g3">
          {cs.map((c) => {
            const pct = c.total ? Math.round((c.completed / c.total) * 100) : 0;
            return (
              <Link key={c.slug} href={`/learn/${c.slug}`} className="course-card">
                <div className="cover" style={{ background: c.coverColor }}><span>{c.title}</span></div>
                <div className="course-body">
                  <div className="row"><ModeBadge mode={c.accessMode} />{c.sources.map((s: string) => <span key={s} className="badge">{SOURCE_LABEL[s]}</span>)}</div>
                  <Bar pct={pct} />
                  <div className="spread small"><span>{c.completed}/{c.total} bài · {pct}%</span><span className="muted">{c.expiresAt ? `Hết hạn ${date(c.expiresAt)}` : 'Không thời hạn'}</span></div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
      {orders.length > 0 && (
        <div className="card" style={{ marginTop: 24 }}>
          <h2>Đơn hàng</h2>
          <table>
            <thead><tr><th>Mã đơn</th><th>Khóa học</th><th>Cách trả</th><th className="num">Số tiền</th><th>Trạng thái</th></tr></thead>
            <tbody>{orders.map((o) => (
              <tr key={o.code}><td><Link href={`/orders/${o.code}`}>{o.code}</Link></td><td>{o.items[0]?.titleSnapshot}</td><td>{METHOD_LABEL[o.method]}</td>
                <td className="num">{vnd(o.totalVnd)}</td><td><span className={`badge ${o.status === 'PAID' ? 'ok' : o.status === 'PENDING' ? 'warn' : 'bad'}`}>{ORDER_STATUS[o.status]}</span></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
