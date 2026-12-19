'use client';
import { useEffect, useState } from 'react';
import { initials, relTime } from '@lms/ui/format';
import { api } from '@/lib/api';

export function Discussion({ slug, lessonId }: { slug: string; lessonId: string }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [body, setBody] = useState('');
  const [reply, setReply] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = () => api(`/learn/${slug}/lessons/${lessonId}/discussions`).then(setItems);
  useEffect(() => { void load(); }, [lessonId]); // eslint-disable-line
  const post = async (text: string, parentId?: string) => {
    setErr(null);
    try { await api(`/learn/${slug}/lessons/${lessonId}/discussions`, { body: { body: text, parentId } }); setBody(''); setReply({}); await load(); }
    catch (e: any) { setErr(e.message); }
  };
  const Person = ({ d }: { d: any }) => (
    <div className="row-sm"><span className="strong small">{d.authorName}</span>{d.isStaff && <span className="tag tag-brand">Giảng viên</span>}<span className="tiny muted">{relTime(d.createdAt)}</span></div>
  );
  return (
    <div className="stack-lg">
      <div>
        <label className="label" htmlFor="q">Đặt câu hỏi về bài này</label>
        <textarea id="q" className="textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Giảng viên và người học khác sẽ thấy câu hỏi của bạn" maxLength={4000} />
        {err && <div className="hint" style={{ color: 'var(--bad)' }}>{err}</div>}
        <div style={{ marginTop: 8 }}><button className="btn btn-sm" disabled={body.trim().length < 2} onClick={() => post(body)}>Gửi câu hỏi</button></div>
      </div>
      {items === null ? <div className="skeleton" style={{ height: 80 }} /> : items.length === 0 ? <p className="muted small">Chưa có câu hỏi nào cho bài này.</p> : items.map((d) => (
        <div key={d.id} className="qa">
          <span className="avatar avatar-sm">{initials(d.authorName)}</span>
          <div className="grow">
            <Person d={d} />
            <p style={{ whiteSpace: 'pre-line', marginTop: 4 }}>{d.body}</p>
            {d.replies.map((r: any) => (<div key={r.id} className="reply"><Person d={r} /><p style={{ whiteSpace: 'pre-line', marginTop: 4 }}>{r.body}</p></div>))}
            <div className="row" style={{ marginTop: 8, flexWrap: 'nowrap' }}>
              <input className="input input-sm" placeholder="Trả lời" value={reply[d.id] ?? ''} onChange={(e) => setReply({ ...reply, [d.id]: e.target.value })} />
              <button className="btn btn-sm btn-ghost" style={{ height: 36 }} disabled={(reply[d.id] ?? '').trim().length < 2} onClick={() => post(reply[d.id], d.id)}>Gửi</button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
