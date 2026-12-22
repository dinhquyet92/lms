import Link from 'next/link';
import { date } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { NewProject } from './NewProject';

export const metadata = { title: 'Dự án đào tạo' };

export default async function Projects() {
  const me = (await getMe())!;
  const [ps, courses, orgs] = await Promise.all([serverApi<any[]>('/admin/projects'), me.role === 'ADMIN' ? serverApi<any[]>('/admin/courses') : Promise.resolve([]), me.role === 'ADMIN' ? serverApi<any[]>('/admin/organizations') : Promise.resolve([])]);
  return (
    <div className="page">
      <PageHead title="Dự án đào tạo doanh nghiệp" sub={me.role === 'ADMIN' ? 'Hợp đồng đào tạo theo số suất. Doanh nghiệp thanh toán theo hợp đồng, không cần từng người học trả tiền.' : 'Các dự án đào tạo của đơn vị bạn.'}
        actions={me.role === 'ADMIN' ? <NewProject orgs={orgs.map((o) => ({ id: o.id, name: o.name }))} courses={courses.map((c) => ({ id: c.id, title: c.title, accessMode: c.accessMode }))} /> : null} />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Dự án</th><th>Đơn vị</th><th>Số suất</th><th>Thời hạn</th><th>Khóa học</th><th>Hợp đồng</th></tr></thead>
          <tbody>
            {ps.map((p) => (
              <tr key={p.id}>
                <td><Link className="strong" href={`/projects/${p.id}`}>{p.name}</Link><div className="tiny muted">HĐ {p.contractNo}</div></td>
                <td className="small">{p.org}</td>
                <td style={{ minWidth: 140 }}><div className="small num">{p.used} / {p.seats} đã dùng</div><div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${Math.min(100, (p.used / p.seats) * 100)}%` }} /></div></td>
                <td className="small">{date(p.startsAt)} đến {date(p.endsAt)}{p.status === 'EXPIRED' && <div><span className="tag">Đã hết hạn</span></div>}</td>
                <td className="small" style={{ maxWidth: 260 }}>{p.courses.join(', ')}</td>
                <td>{p.contractPaid ? <span className="tag tag-ok">Đã thanh toán</span> : <span className="tag tag-warn">Chưa thanh toán</span>}</td>
              </tr>
            ))}
            {!ps.length && <tr><td colSpan={6} className="empty">Chưa có dự án nào.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
