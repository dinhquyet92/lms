'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, vnd } from '@/lib/api';
import { ErrorBox, Loading, ModeBadge } from '@/components/ui';

export default function AdminCourses() {
  const [cs, setCs] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api('/admin/courses').then(setCs);
  useEffect(() => { void load(); }, []);
  const save = async () => {
    setErr(null);
    try {
      await api(`/admin/courses/${edit.id}`, { method: 'PATCH', body: { accessMode: edit.accessMode, priceVnd: Number(edit.priceVnd), published: edit.status === 'PUBLISHED' } });
      setEdit(null); await load();
    } catch (e: any) { setErr(e.message); }
  };
  if (!cs) return <Loading />;
  return (
    <>
      <h1>Khóa học</h1>
      <p className="muted" style={{ marginBottom: 16 }}>Mỗi khóa có một chế độ: Miễn phí, Trả phí (bán lẻ) hoặc Riêng tư (chỉ cấp theo dự án, mã, lời mời). Khóa trả phí vẫn cấp được cho dự án.</p>
      <ErrorBox error={err} />
      <div className="card">
        <table>
          <thead><tr><th>Khóa học</th><th>Chế độ</th><th className="num">Giá</th><th className="num">Bài</th><th className="num">Ghi danh</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{cs.map((c) => edit?.id === c.id ? (
            <tr key={c.id}>
              <td><b>{c.title}</b></td>
              <td><select value={edit.accessMode} onChange={(e) => setEdit({ ...edit, accessMode: e.target.value })}>
                <option value="FREE">Miễn phí</option><option value="PAID">Trả phí</option><option value="PRIVATE">Riêng tư</option></select></td>
              <td><input type="number" min={0} step={1000} value={edit.priceVnd} disabled={edit.accessMode !== 'PAID'} onChange={(e) => setEdit({ ...edit, priceVnd: e.target.value })} /></td>
              <td className="num">{c.lessons}</td><td className="num">{c.enrollments}</td>
              <td><select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="PUBLISHED">Đã xuất bản</option><option value="DRAFT">Bản nháp</option></select></td>
              <td><div className="row" style={{ flexWrap: 'nowrap' }}><button className="btn sm" onClick={save}>Lưu</button><button className="btn gray sm" onClick={() => setEdit(null)}>Hủy</button></div></td>
            </tr>
          ) : (
            <tr key={c.id}>
              <td><Link href={`/courses/${c.slug}`}><b>{c.title}</b></Link></td>
              <td><ModeBadge mode={c.accessMode} /></td>
              <td className="num">{c.accessMode === 'PAID' ? vnd(c.priceVnd) : '—'}</td>
              <td className="num">{c.lessons}</td><td className="num">{c.enrollments}</td>
              <td>{c.status === 'PUBLISHED' ? <span className="badge ok">Đã xuất bản</span> : <span className="badge">Bản nháp</span>}</td>
              <td><button className="btn gray sm" onClick={() => setEdit({ ...c })}>Sửa</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
