'use client';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '@/lib/api';

/** Sổ điểm của khóa: điểm cao nhất mỗi bài có điểm, điểm tổng theo trọng số, số bài xong, chứng chỉ. */
export function Gradebook({ courseId }: { courseId: string }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api(`/admin/courses/${courseId}/gradebook`).then(setD).catch((e) => setErr(e.message)); }, [courseId]);
  if (err) return <div className="notice notice-warn">{err}</div>;
  if (!d) return <div className="card card-pad muted">Đang tải sổ điểm…</div>;
  if (!d.items.length) return <div className="card empty"><h4>Khóa chưa có bài nào tính điểm</h4>Sổ điểm tính theo bài kiểm tra và bài tập của phiên bản đang xuất bản.</div>;
  return (
    <div className="card">
      <div className="card-head">
        <h3>Sổ điểm ({d.rows.length} học viên)</h3>
        <a className="btn btn-secondary btn-sm" href={`/api/admin/courses/${courseId}/gradebook.xlsx`}><Download size={14} />Tải Excel</a>
      </div>
      <p className="small muted card-body" style={{ paddingBottom: 0 }}>
        Mỗi ô là điểm cao nhất của học viên ở bài đó. Điểm tổng tính theo trọng số (ghi trong ngoặc), bài chưa làm tính 0.
        {d.minGradePercent ? ` Cần điểm tổng từ ${d.minGradePercent}% để nhận chứng chỉ.` : ' Khóa không đặt điểm tổng tối thiểu để nhận chứng chỉ.'}
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Học viên</th>{d.items.map((i: any) => <th key={i.lessonId} className="right">{i.title} <span className="muted">(x{i.weight})</span>{i.selfReported && <div className="tiny" style={{ color: "var(--warn)" }} title="Điểm do chính gói SCORM, cmi5 gửi lên từ trình duyệt người học; không dùng cho thi quan trọng">gói tự báo điểm</div>}</th>)}<th className="right">Điểm tổng</th><th className="right">Bài đã xong</th><th>Chứng chỉ</th></tr></thead>
          <tbody>
            {d.rows.map((r: any) => (
              <tr key={r.userId}>
                <td><div className="strong">{r.fullName}</div><div className="small muted">{r.email}</div></td>
                {d.items.map((i: any) => <td key={i.lessonId} className="right num">{r.scores[i.lessonId] ?? <span className="muted">-</span>}</td>)}
                <td className={`right num strong ${d.minGradePercent && r.grade !== null && r.grade < d.minGradePercent ? 'text-danger' : ''}`}>{r.grade ?? '-'}{r.grade !== null && '%'}</td>
                <td className="right num">{r.completed}/{r.total}</td>
                <td>{r.certified ? <span className="tag tag-ok">Đã cấp</span> : <span className="muted small">Chưa</span>}</td>
              </tr>
            ))}
            {!d.rows.length && <tr><td colSpan={d.items.length + 4} className="muted">Chưa có học viên.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
