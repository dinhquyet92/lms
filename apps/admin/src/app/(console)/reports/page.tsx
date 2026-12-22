import Link from 'next/link';
import { Download } from 'lucide-react';
import { METHOD_LABEL, vnd } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';

export const metadata = { title: 'Báo cáo doanh thu' };

interface Rev { from: string; to: string; groupBy: string; rows: { period: string; grossVnd: number; refundsVnd: number; netVnd: number; orders: number; refunds: number }[];
  total: { grossVnd: number; refundsVnd: number; netVnd: number; orders: number; refunds: number }; byMethod: { method: string; netVnd: number }[] }
interface Crs { rows: { slug: string; title: string; accessMode: string; sold: number; refundedUnits: number; grossVnd: number; refundsVnd: number; netVnd: number; newLearners: number; learners: number; completed: number; completionRate: number | null }[] }

const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const shift = (d: string, days: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + days * 86400_000).toISOString().slice(0, 10);

export default async function Reports({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; groupBy?: string }> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const [rev, crs] = await Promise.all([serverApi<Rev>(`/admin/reports/revenue${qs ? `?${qs}` : ''}`), serverApi<Crs>(`/admin/reports/courses${qs ? `?${qs}` : ''}`)]);
  const max = Math.max(1, ...rev.rows.map((r) => Number(r.grossVnd)));
  const today = vnToday();
  const presets: [string, string, string][] = [
    ['7 ngày', shift(today, -6), today], ['30 ngày', shift(today, -29), today],
    ['Tháng này', `${today.slice(0, 8)}01`, today], ['Năm nay', `${today.slice(0, 4)}-01-01`, today],
  ];
  const q = (p: Record<string, string>) => `/reports?${new URLSearchParams({ from: rev.from, to: rev.to, groupBy: rev.groupBy, ...p })}`;
  return (
    <div className="page">
      <PageHead title="Báo cáo doanh thu" sub="Tính theo dòng tiền: tiền vào tính vào ngày thanh toán, tiền hoàn trừ vào ngày hoàn. Số của ngày đã qua không đổi khi có hoàn tiền sau đó."
        actions={<a className="btn btn-secondary" href={`/api/admin/reports/export.xlsx?from=${rev.from}&to=${rev.to}`}><Download size={16} />Tải Excel</a>} />
      <form className="list-filter" method="get">
        <div className="seg">{presets.map(([l, f, t]) => <Link key={l} className={rev.from === f && rev.to === t ? 'on' : ''} href={q({ from: f, to: t })}>{l}</Link>)}</div>
        <label className="small muted">Từ <input className="input input-sm" type="date" name="from" defaultValue={rev.from} /></label>
        <label className="small muted">đến <input className="input input-sm" type="date" name="to" defaultValue={rev.to} /></label>
        <select className="input input-sm" name="groupBy" defaultValue={rev.groupBy} style={{ width: 'auto' }} aria-label="Gộp theo"><option value="day">Theo ngày</option><option value="month">Theo tháng</option></select>
        <button className="btn btn-secondary btn-sm" type="submit">Xem</button>
      </form>
      <div className="kpis">
        <div className="kpi"><span>Tiền vào</span><b className="num">{vnd(rev.total.grossVnd)}</b><div className="tiny muted">{rev.total.orders} lượt thanh toán</div></div>
        <div className="kpi"><span>Hoàn tiền</span><b className="num">{vnd(rev.total.refundsVnd)}</b><div className="tiny muted">{rev.total.refunds} đơn hoàn</div></div>
        <div className="kpi"><span>Thực thu</span><b className="num">{vnd(rev.total.netVnd)}</b></div>
        <div className="kpi"><span>Theo cách trả</span><div className="small" style={{ marginTop: 8 }}>{rev.byMethod.filter((m) => Number(m.netVnd)).map((m) => <div key={m.method} className="spread"><span>{METHOD_LABEL[m.method] ?? m.method}</span><span className="num">{vnd(m.netVnd)}</span></div>)}</div></div>
      </div>
      <div className="card table-wrap" style={{ marginBottom: 24 }}>
        <div className="card-head"><span className="strong">Theo {rev.groupBy === 'month' ? 'tháng' : 'ngày'}</span></div>
        <table className="table">
          <thead><tr><th>{rev.groupBy === 'month' ? 'Tháng' : 'Ngày'}</th><th style={{ width: '40%' }} /><th className="right">Tiền vào</th><th className="right">Hoàn tiền</th><th className="right">Thực thu</th><th className="right">Đơn</th></tr></thead>
          <tbody>
            {rev.rows.map((r) => (
              <tr key={r.period}>
                <td className="num nowrap">{r.period}</td>
                <td><div className="bar" aria-hidden="true"><i style={{ width: `${(Number(r.grossVnd) / max) * 100}%` }} /></div></td>
                <td className="right num">{vnd(r.grossVnd)}</td>
                <td className="right num">{Number(r.refundsVnd) ? vnd(r.refundsVnd) : ''}</td>
                <td className="right num strong">{vnd(r.netVnd)}</td>
                <td className="right num">{r.orders}{r.refunds ? <span className="tiny muted"> / hoàn {r.refunds}</span> : ''}</td>
              </tr>
            ))}
            {!rev.rows.length && <tr><td colSpan={6} className="empty">Không có giao dịch trong khoảng này.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card table-wrap">
        <div className="card-head"><span className="strong">Theo khóa học</span><span className="tiny muted">Tiền theo kỳ đã chọn; học viên và hoàn thành tính đến hôm nay</span></div>
        <table className="table">
          <thead><tr><th>Khóa học</th><th className="right">Lượt bán</th><th className="right">Thực thu</th><th className="right">Học viên mới</th><th className="right">Đang có quyền học</th><th className="right">Hoàn thành</th><th className="right">Tỉ lệ hoàn thành</th></tr></thead>
          <tbody>
            {crs.rows.map((c) => (
              <tr key={c.slug}>
                <td>{c.title}</td>
                <td className="right num">{c.sold || ''}{c.refundedUnits ? <span className="tiny muted"> / hoàn {c.refundedUnits}</span> : ''}</td>
                <td className="right num">{Number(c.netVnd) || Number(c.grossVnd) ? vnd(c.netVnd) : ''}</td>
                <td className="right num">{c.newLearners || ''}</td>
                <td className="right num">{c.learners}</td>
                <td className="right num">{c.completed}</td>
                <td className="right num">{c.completionRate != null ? `${c.completionRate}%` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
