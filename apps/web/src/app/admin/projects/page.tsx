'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, date } from '@/lib/api';
import { useMe } from '@/lib/me';
import { Bar, ErrorBox, Loading } from '@/components/ui';

export default function Projects() {
  const { me } = useMe();
  const router = useRouter();
  const [ps, setPs] = useState<any[] | null>(null);
  const [courses, setCourses] = useState<any[]>([]);
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ orgName: '', name: '', contractNo: '', seats: 30, startsAt: today, endsAt: new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10), courseIds: [] as string[], note: '' });
  useEffect(() => {
    api('/admin/projects').then(setPs);
    if (me?.role === 'ADMIN') api('/admin/courses').then(setCourses);
  }, [me]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      const r = await api<{ id: string }>('/admin/projects', { body: { ...f, seats: Number(f.seats), startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt + 'T23:59:59+07:00').toISOString() } });
      router.push(`/admin/projects/${r.id}`);
    } catch (e: any) { setErr(e.message); }
  };
  const toggle = (id: string) => setF({ ...f, courseIds: f.courseIds.includes(id) ? f.courseIds.filter((x) => x !== id) : [...f.courseIds, id] });
  if (!ps) return <Loading />;
  return (
    <>
      <div className="spread" style={{ marginBottom: 14 }}>
        <div><h1>Dự án doanh nghiệp</h1><p className="muted">Đơn vị ký hợp đồng và trả một lần cho cả nhóm; LMS cấp suất học, không thu tiền từng tài khoản.</p></div>
        {me?.role === 'ADMIN' && <button className="btn" onClick={() => setShow(!show)}>{show ? 'Đóng' : 'Tạo dự án'}</button>}
      </div>
      {show && (
        <form className="card" onSubmit={create} style={{ marginBottom: 18 }}>
          <h2>Dự án mới</h2>
          <ErrorBox error={err} />
          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field"><label>Đơn vị</label><input required value={f.orgName} onChange={(e) => setF({ ...f, orgName: e.target.value })} placeholder="Công ty TNHH XYZ" /></div>
            <div className="field"><label>Tên dự án</label><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Đào tạo quý I/2027" /></div>
            <div className="field"><label>Số hợp đồng</label><input required value={f.contractNo} onChange={(e) => setF({ ...f, contractNo: e.target.value })} /></div>
            <div className="field"><label>Số suất</label><input type="number" min={1} required value={f.seats} onChange={(e) => setF({ ...f, seats: Number(e.target.value) })} /></div>
            <div className="field"><label>Bắt đầu</label><input type="date" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></div>
            <div className="field"><label>Kết thúc</label><input type="date" required value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></div>
          </div>
          <div className="field"><label>Khóa học trong dự án</label>
            <div className="row">{courses.map((c) => (
              <label key={c.id} className="badge" style={{ cursor: 'pointer', padding: '6px 12px', background: f.courseIds.includes(c.id) ? '#e8eefc' : undefined, color: f.courseIds.includes(c.id) ? 'var(--brand)' : undefined }}>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={f.courseIds.includes(c.id)} onChange={() => toggle(c.id)} />{c.title}</label>))}</div></div>
          <div className="field"><label>Ghi chú thanh toán hợp đồng</label><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Thanh toán ngoài hệ thống, theo hợp đồng" /></div>
          <button className="btn">Tạo dự án</button>
        </form>
      )}
      <div className="card">
        {ps.length === 0 ? <div className="empty">Chưa có dự án</div> : (
          <table>
            <thead><tr><th>Dự án</th><th>Đơn vị</th><th>Khóa học</th><th>Suất đã dùng</th><th>Thời hạn</th><th>Hợp đồng</th></tr></thead>
            <tbody>{ps.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/admin/projects/${p.id}`}><b>{p.name}</b></Link><br /><span className="muted small">{p.contractNo}</span></td>
                <td>{p.org}</td><td className="small">{p.courses.join(', ')}</td>
                <td style={{ minWidth: 130 }}><div className="small">{p.used}/{p.seats}</div><Bar pct={(p.used / p.seats) * 100} /></td>
                <td className="small">{date(p.startsAt)} – {date(p.endsAt)}<br />{p.status === 'ACTIVE' ? <span className="badge ok">Đang chạy</span> : <span className="badge bad">Hết hạn</span>}</td>
                <td>{p.contractPaid ? <span className="badge ok">Đã thanh toán</span> : <span className="badge warn">Chưa thanh toán</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
