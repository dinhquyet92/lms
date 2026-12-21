'use client';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';

const VERB: Record<string, [string, string]> = {
  launched: ['Mở bài', ''], completed: ['Hoàn thành', 'ok'], attempted: ['Bắt đầu làm', 'brand'], passed: ['Đạt', 'ok'], failed: ['Chưa đạt', 'warn'],
};

/** Nhật ký học tập của khóa theo xAPI: xem 100 sự kiện mới nhất, tải 500 statement dạng JSON để nạp vào LRS. */
export function LearningRecords({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<any[]>(`/admin/courses/${courseId}/learning-records`).then(setRows).catch((e) => setErr(e.message)); }, [courseId]);
  const download = () => {
    const blob = new Blob([JSON.stringify(rows ?? [], null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `xapi-statements-${courseId}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  if (err) return <div className="notice notice-bad">{err}</div>;
  if (!rows) return <div className="card card-pad muted">Đang tải nhật ký...</div>;
  return (
    <div className="card table-wrap">
      <div className="card-head">
        <h3>Nhật ký học tập</h3>
        <button className="btn btn-secondary btn-sm" disabled={!rows.length} onClick={download}><Download size={15} />Tải statement xAPI</button>
      </div>
      <table className="table">
        <thead><tr><th>Thời điểm</th><th>Học viên</th><th>Hành động</th><th>Nội dung</th><th className="right">Kết quả</th></tr></thead>
        <tbody>
          {rows.slice(0, 100).map((r) => {
            const v = r.verb.id.split('/').pop();
            const [label, tone] = VERB[v] ?? [r.verb.display['vi-VN'], ''];
            const score = r.result?.score?.raw;
            const watched = r.result?.extensions && Object.entries(r.result.extensions).find(([k]) => k.endsWith('watched-percent'))?.[1];
            return (
              <tr key={r.id}>
                <td className="small">{dateTime(r.timestamp)}</td>
                <td>{r.actor.name ?? <span className="muted">Người dùng đã xóa</span>}</td>
                <td><span className={`tag${tone ? ` tag-${tone}` : ''}`}>{label}</span></td>
                <td>{r.object.definition.name['vi-VN']}{r.object.definition.type.endsWith('/course') && <span className="tiny muted"> (khóa học)</span>}</td>
                <td className="right num small">{score !== undefined ? `${score}%` : watched !== undefined ? `xem ${watched}%` : ''}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={5} className="empty">Chưa có hoạt động học tập nào.</td></tr>}
        </tbody>
      </table>
      <p className="small muted card-body">Mỗi dòng là một statement theo chuẩn xAPI 1.0.3 (người học, hành động, nội dung, kết quả). Học viên được định danh bằng mã tài khoản, không kèm email. Tệp tải về nạp được vào kho LRS bất kỳ.</p>
    </div>
  );
}
