import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Award, BookOpen, CirclePlay, Download, ReceiptText } from 'lucide-react';
import { CourseArt } from '@lms/ui/art';
import { date, dateTime, ORDER_STATUS, relTime, SOURCE_LABEL, vnd } from '@lms/ui/format';
import { categoryIcon } from '@/components/categoryIcon';
import { getMe, serverApi } from '@/lib/server';

export const metadata = { title: 'Học của tôi' };

interface MyCourse { slug: string; title: string; instructor: string; coverColor: string; category: string; sources: string[]; expiresAt: string | null;
  completed: number; total: number; lastActivity: string | null; lastLesson: { id: string; title: string } | null; certificate: string | null }

export default async function MyLearning({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await getMe();
  if (!me) redirect('/login?next=/my-learning');
  const tab = (await searchParams).tab ?? 'progress';
  const [courses, certs0, orders] = await Promise.all([serverApi<MyCourse[]>('/me/courses'), serverApi<any[]>('/me/certificates'), tab === 'orders' ? serverApi<any[]>('/me/orders') : Promise.resolve([])]);
  const certs = certs0.filter((c) => !c.revokedAt);
  const inProgress = courses.filter((c) => c.completed < c.total);
  const done = courses.filter((c) => c.total && c.completed >= c.total);
  const current = inProgress.find((c) => c.lastActivity) ?? inProgress[0];
  const list = tab === 'done' ? done : inProgress;
  const pct = (c: MyCourse) => (c.total ? Math.round((c.completed / c.total) * 100) : 0);
  return (
    <div className="container">
      <div className="page-head">
        <h1>Học của tôi</h1>
        <p className="muted" style={{ marginTop: 4 }}>Xin chào {me.fullName}</p>
      </div>
      {current && tab === 'progress' && (
        <div className="card continue" style={{ marginTop: 24 }}>
          <div className="cc-thumb"><CourseArt slug={current.slug} color={current.coverColor} icon={categoryIcon(current.category)} /></div>
          <div className="stack">
            <span className="small muted">Tiếp tục học{current.lastActivity ? `, lần cuối ${relTime(current.lastActivity)}` : ''}</span>
            <h2 style={{ fontSize: 22 }}>{current.title}</h2>
            {current.lastLesson && <p className="sub">Bài đang học: {current.lastLesson.title}</p>}
            <div className="row" style={{ maxWidth: 420 }}><div className="bar grow"><i style={{ width: `${pct(current)}%` }} /></div><span className="small strong">{pct(current)}%</span></div>
            <div><Link className="btn" href={`/learn/${current.slug}${current.lastLesson ? `?lesson=${current.lastLesson.id}` : ''}`}><CirclePlay size={18} />Học tiếp</Link></div>
          </div>
        </div>
      )}
      <div className="tabs" style={{ marginTop: 28 }}>
        <Link href="/my-learning" className={tab === 'progress' ? 'on' : ''}>Đang học ({inProgress.length})</Link>
        <Link href="/my-learning?tab=done" className={tab === 'done' ? 'on' : ''}>Đã hoàn thành ({done.length})</Link>
        <Link href="/my-learning?tab=certificates" className={tab === 'certificates' ? 'on' : ''}>Chứng chỉ ({certs.length})</Link>
        <Link href="/my-learning?tab=orders" className={tab === 'orders' ? 'on' : ''}>Đơn hàng</Link>
      </div>
      {tab === 'orders' ? (
        orders.length ? (
          <div className="card" style={{ marginTop: 8 }}>
            <table className="table">
              <thead><tr><th>Đơn</th><th>Khóa học</th><th className="right">Số tiền</th><th>Trạng thái</th><th>Ngày</th></tr></thead>
              <tbody>{orders.map((o) => (
                <tr key={o.code}>
                  <td><Link href={`/orders/${o.code}`} className="mono">{o.code}</Link></td>
                  <td className="small">{o.items.map((i: any) => i.titleSnapshot).join(', ')}</td>
                  <td className="right num">{vnd(o.totalVnd)}</td>
                  <td><span className={`tag tag-${ORDER_STATUS[o.status]?.[1] ?? ''}`}>{ORDER_STATUS[o.status]?.[0] ?? o.status}</span></td>
                  <td className="small muted nowrap">{dateTime(o.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <div className="empty"><ReceiptText size={40} /><h4>Chưa có đơn hàng</h4><p>Các đơn mua khóa học sẽ hiện ở đây.</p></div>
      ) : tab === 'certificates' ? (
        certs.length ? (
          <div className="ml-list">
            {certs.map((c) => (
              <div key={c.code} className="card card-pad stack">
                <Award size={28} color="var(--brand)" />
                <h3>{c.courseTitle}</h3>
                <p className="small muted">Cấp ngày {date(c.issuedAt)}<span className="dot" />Mã {c.code}</p>
                <div className="row"><Link className="btn btn-sm" href={`/certificates/${c.code}`}>Xem chứng chỉ</Link>
                  {c.hasPdf && <a className="btn btn-sm btn-ghost" href={`/api/certificates/${c.code}/pdf`}><Download size={16} />PDF</a>}</div>
              </div>
            ))}
          </div>
        ) : <div className="empty"><Award size={40} /><h4>Chưa có chứng chỉ</h4><p>Hoàn thành mọi bài và bài kiểm tra của một khóa để nhận chứng chỉ.</p></div>
      ) : list.length ? (
        <div className="ml-list">
          {list.map((c) => (
            <Link key={c.slug} href={`/learn/${c.slug}`} className="cc ml-card">
              <div className="cc-thumb"><CourseArt slug={c.slug} color={c.coverColor} icon={categoryIcon(c.category)} /></div>
              <div className="cc-body">
                <span className="cc-title clamp2">{c.title}</span>
                <span className="cc-meta">{c.instructor}</span>
                <div className="row-sm" style={{ marginTop: 4 }}>{c.sources.map((s) => <span key={s} className="tag">{SOURCE_LABEL[s]}</span>)}</div>
                <div className={`bar ${pct(c) === 100 ? 'bar-ok' : ''}`} style={{ marginTop: 6 }}><i style={{ width: `${pct(c)}%` }} /></div>
                <div className="spread small"><span>{pct(c) === 100 ? 'Đã hoàn thành' : `${pct(c)}% hoàn thành`}</span><span className="muted">{c.expiresAt ? `Học đến ${date(c.expiresAt)}` : ''}</span></div>
                {c.certificate && <span className="small" style={{ color: 'var(--brand)' }}>Đã có chứng chỉ</span>}
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="empty"><BookOpen size={40} /><h4>{tab === 'done' ? 'Chưa hoàn thành khóa nào' : 'Bạn chưa học khóa nào'}</h4><p><Link href="/search">Tìm một khóa học</Link> hoặc <Link href="/activate">nhập mã kích hoạt</Link> từ công ty.</p></div>
      )}
    </div>
  );
}
