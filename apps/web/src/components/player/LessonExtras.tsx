'use client';
import { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { api } from '@/lib/api';

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ext = (f: string) => (f.split('.').pop() ?? '').toUpperCase();
const clock = (s: number) => { const t = Math.floor(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/** Nội dung bài đọc: HTML đã được máy chủ chuyển từ Markdown và lọc thẻ, an toàn để hiển thị. */
export function LessonBody({ html }: { html: string }) {
  if (!html) return null;
  return <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Resources({ items }: { items: { id: string; title: string; filename: string; sizeBytes: number; url: string }[] }) {
  if (!items?.length) return null;
  return (
    <section aria-labelledby="res-h" className="res-box">
      <h3 id="res-h" style={{ fontSize: 16, marginBottom: 8 }}>Tài liệu của bài</h3>
      <ul className="res-list">
        {items.map((r) => (
          <li key={r.id}>
            <FileText size={18} aria-hidden="true" />
            <span className="grow"><span className="strong">{r.title}</span><span className="tiny muted"> · {ext(r.filename)}, {size(r.sizeBytes)}</span></span>
            <a className="btn btn-ghost btn-sm" href={r.url} download aria-label={`Tải ${r.title}`}><Download size={15} />Tải về</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Bản chép lời từ phụ đề: bấm một câu để tua tới đó; câu đang phát được tô đậm. */
export function Transcript({ slug, lessonId, captions, current, onSeek }: { slug: string; lessonId: string; captions: { id: string; label: string }[]; current: number; onSeek: (s: number) => void }) {
  const [cap, setCap] = useState(captions[0]?.id ?? '');
  const [cues, setCues] = useState<{ start: number; end: number; text: string }[] | null>(null);
  useEffect(() => {
    setCues(null);
    api<{ cues: any[] }>(`/learn/${slug}/lessons/${lessonId}/transcript?caption=${cap}`).then((r) => setCues(r.cues)).catch(() => setCues([]));
  }, [slug, lessonId, cap]);
  return (
    <div className="stack">
      {captions.length > 1 && (
        <label className="row-sm small">Ngôn ngữ
          <select className="input input-sm" value={cap} onChange={(e) => setCap(e.target.value)} style={{ width: 'auto' }}>
            {captions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      )}
      {cues === null ? <p className="muted">Đang tải bản chép lời...</p> : !cues.length ? <p className="muted">Video này chưa có bản chép lời.</p> : (
        <ol className="transcript">
          {cues.map((c, i) => {
            const on = current >= c.start && current < c.end;
            return (
              <li key={i}>
                <button type="button" className={on ? 'on' : ''} aria-current={on ? 'true' : undefined} onClick={() => onSeek(c.start)}>
                  <span className="tiny muted num">{clock(c.start)}</span><span>{c.text}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** Điều kiện hoàn thành bài: phần trăm video đã xem hoặc thời gian đọc còn lại. */
export function useReadCountdown(sec: number) {
  const [left, setLeft] = useState(sec);
  useEffect(() => {
    setLeft(sec);
    if (!sec) return;
    const t = setInterval(() => setLeft((x) => (x > 0 ? x - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [sec]);
  return left;
}

export function WatchProgress({ percent, need }: { percent: number; need: number }) {
  const ok = percent >= need;
  return (
    <div className="watch" role="status" aria-live="polite">
      <div className="watch-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, percent)}%` }} /><i style={{ left: `${need}%` }} /></div>
      <span className="small">{ok ? `Đã xem ${percent}%, đủ điều kiện hoàn thành` : `Đã xem ${percent}%. Cần xem ít nhất ${need}% để hoàn thành bài. Tua tới không được tính.`}</span>
    </div>
  );
}
