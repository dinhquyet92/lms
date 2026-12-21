'use client';
import { useState } from 'react';
import { api } from '@/lib/api';

const STATUS: Record<string, string> = { OPEN: 'đang chờ giảng viên xem', ACCEPTED: 'đã được chấp nhận', REJECTED: 'không được chấp nhận' };

/** Xin phúc khảo một bài đã có điểm (mỗi bài một lần), hoặc xem kết quả phúc khảo. */
export function Appeal({ kind, id, appeal, onSent }: { kind: 'attempts' | 'submissions'; id: string; appeal: any; onSent: (a: any) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (appeal) return (
    <div className={`notice ${appeal.status === 'ACCEPTED' ? 'notice-ok' : 'notice-info'}`} role="status">
      <span>Yêu cầu phúc khảo {STATUS[appeal.status]}.{appeal.status === 'ACCEPTED' && appeal.newScore !== null ? ` Điểm mới: ${appeal.newScore}%.` : ''}{appeal.response ? ` Giảng viên trả lời: ${appeal.response}` : ''}</span>
    </div>
  );
  if (!open) return <div><button className="btn btn-text btn-sm" onClick={() => setOpen(true)}>Xin phúc khảo điểm</button></div>;
  const send = async () => {
    setBusy(true); setErr(null);
    try { await api(`/learn/${kind}/${id}/appeal`, { body: { reason } }); onSent({ status: 'OPEN', reason, response: null, newScore: null }); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card card-pad stack">
      <label className="label" htmlFor={`ap-${id}`}>Vì sao bạn muốn xem lại điểm?</label>
      <textarea id={`ap-${id}`} className="input textarea" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Nêu câu hoặc tiêu chí bạn thấy chấm chưa đúng và lý do" />
      <p className="small muted">Mỗi bài được phúc khảo một lần. Giảng viên có thể giữ hoặc sửa điểm.</p>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      <div className="row"><button className="btn" disabled={busy || reason.trim().length < 10} onClick={send}>Gửi yêu cầu</button><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button></div>
    </div>
  );
}
