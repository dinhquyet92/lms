'use client';
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { clock, relTime } from '@lms/ui/format';
import { api } from '@/lib/api';

export function Notes({ slug, lessonId, currentSec }: { slug: string; lessonId: string; currentSec: number }) {
  const [notes, setNotes] = useState<any[] | null>(null);
  const [body, setBody] = useState('');
  const load = () => api(`/learn/${slug}/lessons/${lessonId}/notes`).then(setNotes);
  useEffect(() => { void load(); }, [lessonId]); // eslint-disable-line
  const add = async () => { await api(`/learn/${slug}/lessons/${lessonId}/notes`, { body: { body, positionSec: currentSec } }); setBody(''); await load(); };
  const del = async (id: string) => { await api(`/learn/notes/${id}`, { method: 'DELETE' }); await load(); };
  return (
    <div className="stack-lg">
      <div>
        <label className="label" htmlFor="note">Ghi chú mới {currentSec > 0 && <span className="muted">tại {clock(currentSec)}</span>}</label>
        <textarea id="note" className="textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Ghi lại ý chính để xem lại sau" maxLength={2000} />
        <div style={{ marginTop: 8 }}><button className="btn btn-sm" disabled={!body.trim()} onClick={add}>Lưu ghi chú</button></div>
      </div>
      {notes === null ? <div className="skeleton" style={{ height: 60 }} /> : notes.length === 0 ? <p className="muted small">Chưa có ghi chú cho bài này. Chỉ mình bạn thấy ghi chú của bạn.</p> : (
        <div className="stack">
          {notes.map((n) => (
            <div key={n.id} className="note spread" style={{ alignItems: 'flex-start' }}>
              <div className="grow"><div className="tiny muted">{n.positionSec > 0 ? `${clock(n.positionSec)}, ` : ''}{relTime(n.createdAt)}</div><div style={{ whiteSpace: 'pre-line' }}>{n.body}</div></div>
              <button className="icon-btn" aria-label="Xóa ghi chú" onClick={() => del(n.id)}><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
