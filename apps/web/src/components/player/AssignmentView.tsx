'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, CircleCheck, CircleX, FileUp, Hourglass } from 'lucide-react';
import { dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';
import { LessonBody, Resources } from './LessonExtras';
import { LibraryRefs } from './LibraryRefs';
import { Appeal } from './Appeal';

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** Bài tập: đề bài, nộp tệp hoặc bài viết, xem điểm theo tiêu chí và nhận xét, xin phúc khảo. */
export function AssignmentView({ slug, lesson, next }: { slug: string; lesson: any; next: any }) {
  const router = useRouter();
  const a = lesson.assignment;
  const [subs, setSubs] = useState<any[]>(a.submissions);
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const last = subs[0];
  const waiting = last?.status === 'SUBMITTED';
  const passed = subs.some((x) => x.passed);
  const canSubmit = !passed && !waiting && subs.length < a.maxSubmissions;
  const total = a.rubric.reduce((s: number, r: any) => s + r.maxPoints, 0);
  const pick = (list: FileList | null) => {
    setErr(null);
    const add = [...(list ?? [])];
    const bad = add.find((f) => !a.allowedExt.includes(f.name.split('.').pop()?.toLowerCase() ?? ''));
    if (bad) return setErr(`Tệp "${bad.name}" không đúng định dạng. Nhận: ${a.allowedExt.map((e: string) => `.${e}`).join(', ')}`);
    const big = add.find((f) => f.size > a.maxSizeMb * 1048576);
    if (big) return setErr(`Tệp "${big.name}" lớn hơn ${a.maxSizeMb} MB`);
    setFiles([...files, ...add].slice(0, a.maxFiles));
  };
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const fd = new FormData();
      for (const f of files) fd.append('files', f, f.name);
      if (text.trim()) fd.append('text', text.trim());
      const r = await api(`/learn/${slug}/lessons/${lesson.id}/submissions`, { form: fd });
      setSubs([r, ...subs]); setFiles([]); setText('');
      router.refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack-lg">
      <h2 style={{ fontSize: 26 }}>{lesson.title}</h2>
      <LessonBody html={lesson.bodyHtml} />
      <Resources items={lesson.resources} />
      <LibraryRefs items={lesson.library} readingListHref={`/learn/${slug}?view=library`} />
      <div className="card card-pad">
        <h3 style={{ fontSize: 16, marginBottom: 8 }}>Cách chấm ({total} điểm, cần {a.passPercent}% để đạt)</h3>
        {a.rubric.map((r: any) => <div className="rubric-row" key={r.id}><span><b>{r.title}</b>{r.description && <span className="small muted" style={{ display: 'block' }}>{r.description}</span>}</span><span className="num">{r.maxPoints} điểm</span></div>)}
        <p className="small muted" style={{ marginTop: 8 }}>Nộp tối đa {a.maxSubmissions} lần{a.maxFiles ? `, mỗi lần ${a.maxFiles} tệp, mỗi tệp đến ${a.maxSizeMb} MB` : ''}. Đã nộp {subs.length} lần.</p>
      </div>

      {passed && <div className="notice notice-ok" role="status"><CircleCheck size={18} />Bài tập đã đạt, được tính là hoàn thành.</div>}
      {waiting && <div className="notice notice-info" role="status"><Hourglass size={18} />Bài nộp lúc {dateTime(last.submittedAt)} đang chờ giảng viên chấm.</div>}

      {canSubmit && (
        <div className="card card-pad stack">
          <h3 style={{ fontSize: 16 }}>{subs.length ? 'Nộp lại' : 'Nộp bài'}</h3>
          {a.maxFiles > 0 && (
            <div className="drop">
              <FileUp size={24} aria-hidden="true" />
              <p className="small">Định dạng nhận: {a.allowedExt.map((e: string) => `.${e}`).join(', ')}</p>
              <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>Chọn tệp
                <input type="file" hidden multiple accept={a.allowedExt.map((e: string) => `.${e}`).join(',')} onChange={(e) => { pick(e.target.files); e.target.value = ''; }} /></label>
              {files.map((f, i) => (
                <div key={i} className="row-sm small" style={{ justifyContent: 'center', marginTop: 6 }}>{f.name} ({kb(f.size)}) <button className="btn btn-text btn-sm" onClick={() => setFiles(files.filter((_, k) => k !== i))} aria-label={`Bỏ tệp ${f.name}`}>Bỏ</button></div>
              ))}
            </div>
          )}
          {a.allowText && <div><label className="label" htmlFor="sub-text">Bài viết</label><textarea id="sub-text" className="input textarea" rows={6} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} /></div>}
          {err && <div className="notice notice-bad" role="alert">{err}</div>}
          <div className="row"><button className="btn" disabled={busy || (!files.length && !text.trim())} onClick={submit}>Nộp bài</button><span className="small muted">Sau khi nộp, bạn không sửa được bài cho tới khi giảng viên chấm.</span></div>
        </div>
      )}
      {!canSubmit && !passed && !waiting && <div className="notice notice-warn">Bạn đã dùng hết {a.maxSubmissions} lần nộp.</div>}

      {subs.length > 0 && (
        <div className="stack">
          <h3 style={{ fontSize: 16 }}>Các lần nộp</h3>
          {subs.map((s: any) => (
            <div className="card card-pad stack" key={s.id} style={{ gap: 8 }}>
              <div className="spread"><span className="small">Nộp lúc {dateTime(s.submittedAt)}</span>
                {s.status === 'SUBMITTED' ? <span className="tag tag-warn">Chờ chấm</span> : s.passed ? <span className="tag tag-ok"><CircleCheck size={14} />{s.scorePercent}%, đạt</span> : <span className="tag tag-bad"><CircleX size={14} />{s.scorePercent}%, chưa đạt</span>}</div>
              {s.files.map((f: any) => <a key={f.index} className="small" href={f.url}>{f.filename} ({kb(f.sizeBytes)})</a>)}
              {s.text && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{s.text}</p>}
              {s.rubricScores && a.rubric.map((r: any) => <div key={r.id} className="rubric-row small"><span>{r.title}</span><span className="num">{s.rubricScores[r.id] ?? 0}/{r.maxPoints}</span></div>)}
              {s.feedback && <div className="note small"><b>Nhận xét:</b> {s.feedback}</div>}
              {s.status === 'GRADED' && <Appeal kind="submissions" id={s.id} appeal={s.appeal} onSent={(ap) => setSubs(subs.map((x) => (x.id === s.id ? { ...x, appeal: ap } : x)))} />}
            </div>
          ))}
        </div>
      )}
      {passed && next && <div><Link href={`/learn/${slug}?lesson=${next.id}`} className="btn btn-lg">Bài tiếp theo <ArrowRight size={18} /></Link></div>}
    </div>
  );
}
