'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

type Sel = { type: 'attempt' | 'submission' | 'appeal'; id: string } | null;
const KIND: Record<string, string> = { SINGLE: 'Một đáp án', MULTIPLE: 'Nhiều đáp án', TRUE_FALSE: 'Đúng hoặc sai', FILL_BLANK: 'Điền khuyết', MATCHING: 'Ghép đôi', ORDERING: 'Sắp xếp', SHORT_ANSWER: 'Tự luận ngắn' };

/** Câu trả lời của học viên viết thành chữ, theo loại câu. */
function answerText(q: any, a: string[] = []) {
  const opt = (id: string) => q.options?.find((o: any) => o.id === id)?.text ?? id;
  if (!a.length) return 'Bỏ trống';
  switch (q.kind) {
    case 'TRUE_FALSE': return a[0] === 'true' ? 'Đúng' : 'Sai';
    case 'FILL_BLANK': case 'SHORT_ANSWER': return a[0];
    case 'MATCHING': return a.map((p) => { const [l, r] = p.split(':'); return `${q.data?.lefts?.find((x: any) => x.id === l)?.text ?? l} → ${opt(r)}`; }).join('; ');
    case 'ORDERING': return a.map(opt).join(' → ');
    default: return a.map(opt).join(', ');
  }
}
function rightText(q: any) {
  if (q.kind === 'SHORT_ANSWER') return q.data?.sampleAnswer ? `Bài mẫu: ${q.data.sampleAnswer}` : 'Không có bài mẫu';
  if (q.kind === 'MATCHING') return q.data.lefts.map((l: any) => `${l.text} → ${q.options.find((o: any) => o.id === l.id)?.text}`).join('; ');
  if (q.kind === 'FILL_BLANK') return q.correct.join(' hoặc ');
  return answerText(q, q.correct);
}

export function Reviews() {
  const toast = useToast();
  const router = useRouter();
  const [d, setD] = useState<any>(null);
  const [sel, setSel] = useState<Sel>(null);
  const load = useCallback(() => api('/admin/reviews').then(setD).catch((e) => toast.show(e.message)), [toast.show]);
  useEffect(() => { load(); }, [load]);
  const done = async (msg: string) => { toast.show(msg); setSel(null); await load(); router.refresh(); };
  if (!d) return <div className="card card-pad muted">Đang tải…</div>;
  const total = d.attempts.length + d.submissions.length + d.appeals.length;
  const row = (type: any, x: any, what: string) => (
    <button key={x.id} className={`les${sel?.id === x.id ? ' on' : ''}`} style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, cursor: 'pointer' }} onClick={() => setSel({ type, id: x.id })}>
      <span className="grow"><b>{x.learner?.fullName}</b><span className="small muted" style={{ display: 'block' }}>{x.lesson} · {x.course}</span><span className="tiny muted">{what}</span></span>
    </button>
  );
  return (
    <div className="editor">
      <div className="outline">
        {!total && <div className="card-pad muted small">Không còn bài nào chờ chấm.</div>}
        {!!d.appeals.length && <div className="sec"><div className="sec-h">Phúc khảo ({d.appeals.length})</div>{d.appeals.map((x: any) => row('appeal', x, `Gửi ${dateTime(x.createdAt)} · điểm cũ ${x.oldScore}%`))}</div>}
        {!!d.attempts.length && <div className="sec"><div className="sec-h">Bài kiểm tra có tự luận ({d.attempts.length})</div>{d.attempts.map((x: any) => row('attempt', x, `Nộp ${dateTime(x.submittedAt)}`))}</div>}
        {!!d.submissions.length && <div className="sec"><div className="sec-h">Bài tập đã nộp ({d.submissions.length})</div>{d.submissions.map((x: any) => row('submission', x, `Nộp ${dateTime(x.submittedAt)} · ${x.files} tệp`))}</div>}
      </div>
      <div>
        {!sel && <div className="card empty"><h4>Chọn một bài ở cột bên trái</h4>Bài nộp sớm nhất ở trên cùng.</div>}
        {sel?.type === 'attempt' && <AttemptGrader key={sel.id} id={sel.id} onDone={done} toast={toast} />}
        {sel?.type === 'submission' && <SubmissionGrader key={sel.id} id={sel.id} onDone={done} toast={toast} />}
        {sel?.type === 'appeal' && <AppealPanel key={sel.id} id={sel.id} onDone={done} toast={toast} />}
      </div>
      {toast.node}
    </div>
  );
}

/** Bảng các câu của một lượt làm; câu tự luận (hoặc mọi câu khi phúc khảo) có ô nhập điểm. */
function AttemptItems({ a, scores, setScores, editAll }: any) {
  return (
    <div className="stack">
      {a.questions.map((q: any, i: number) => {
        const s = a.itemScores?.[q.id];
        const editable = q.kind === 'SHORT_ANSWER' || editAll;
        return (
          <div className="q-card" key={q.id}>
            <div className="spread"><b>Câu {i + 1} <span className="small muted">({KIND[q.kind]}, {q.points ?? 1} điểm)</span></b>
              {!editable && s && <span className={`tag ${s.earned >= s.max ? 'tag-ok' : s.earned > 0 ? 'tag-warn' : 'tag-bad'}`}>{s.earned}/{s.max}</span>}</div>
            <p style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{q.text}</p>
            <div className="small" style={{ marginTop: 6 }}><span className="muted">Học viên trả lời: </span><span style={{ whiteSpace: 'pre-wrap' }}>{answerText(q, a.answers?.[q.id])}</span></div>
            <div className="small" style={{ marginTop: 4 }}><span className="muted">{q.kind === 'SHORT_ANSWER' ? '' : 'Đáp án đúng: '}</span>{rightText(q)}</div>
            {editable && (
              <label className="row-sm small" style={{ marginTop: 8 }}>Điểm
                <input className="input input-sm num" style={{ width: 80 }} type="number" min={0} max={q.points ?? 1} step={0.25} aria-label={`Điểm câu ${i + 1}`}
                  value={scores[q.id] ?? ''} onChange={(e) => setScores({ ...scores, [q.id]: e.target.value })} /> / {q.points ?? 1}
                {s && !s.pending && <span className="muted">(đang có {s.earned})</span>}
              </label>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AttemptGrader({ id, onDone, toast }: any) {
  const [a, setA] = useState<any>(null);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [fb, setFb] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/admin/attempts/${id}`).then(setA).catch((e) => toast.show(e.message)); }, [id, toast.show]);
  if (!a) return <div className="card card-pad muted">Đang tải…</div>;
  const submit = async () => {
    setBusy(true);
    try {
      const r: any = await api(`/admin/attempts/${id}/grade`, { body: { scores: Object.fromEntries(Object.entries(scores).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])), feedback: fb } });
      await onDone(`Đã chấm: ${r.scorePercent}%, ${r.passed ? 'đạt' : 'chưa đạt'}`);
    } catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>{a.lesson}: {a.learner?.fullName}</h3><span className="small muted">Nộp {dateTime(a.submittedAt)} · điểm đạt {a.passPercent}%</span></div>
      <div className="card-body stack">
        <AttemptItems a={a} scores={scores} setScores={setScores} />
        <div className="field"><label className="label" htmlFor="fb">Nhận xét cho học viên</label><textarea id="fb" className="input textarea" rows={3} value={fb} onChange={(e) => setFb(e.target.value)} /></div>
        <div className="row"><button className="btn" disabled={busy} onClick={submit}>Lưu điểm</button><span className="small muted">Câu trắc nghiệm đã được máy chấm. Học viên thấy điểm và nhận xét ngay sau khi lưu.</span></div>
      </div>
    </div>
  );
}

function SubmissionView({ s, scores, setScores }: any) {
  const total = s.rubric.reduce((x: number, r: any) => x + r.maxPoints, 0);
  const got = s.rubric.reduce((x: number, r: any) => x + Number(scores[r.id] || 0), 0);
  return (
    <div className="stack">
      {s.instructions && <details><summary className="small" style={{ cursor: 'pointer' }}>Xem đề bài</summary><p className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{s.instructions}</p></details>}
      {s.text && <div className="q-card"><div className="label">Bài viết của học viên</div><p style={{ whiteSpace: 'pre-wrap' }}>{s.text}</p></div>}
      {!!s.files.length && <div className="q-card"><div className="label">Tệp đã nộp</div>{s.files.map((f: any) => <div key={f.index}><a href={f.url}>{f.filename}</a> <span className="small muted">({Math.ceil(f.sizeBytes / 1024)} KB)</span></div>)}</div>}
      <div className="q-card">
        <div className="label">Chấm theo tiêu chí ({got}/{total} điểm, {total ? Math.round((got / total) * 100) : 0}%)</div>
        {s.rubric.map((r: any) => (
          <div className="opt" key={r.id}>
            <div className="grow"><b className="small">{r.title}</b>{r.description && <div className="tiny muted">{r.description}</div>}</div>
            <input className="input input-sm num" style={{ width: 80 }} type="number" min={0} max={r.maxPoints} aria-label={`Điểm tiêu chí ${r.title}`} value={scores[r.id] ?? ''} onChange={(e) => setScores({ ...scores, [r.id]: e.target.value })} />
            <span className="small muted">/ {r.maxPoints}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SubmissionGrader({ id, onDone, toast }: any) {
  const [s, setS] = useState<any>(null);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [fb, setFb] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/admin/submissions/${id}`).then(setS).catch((e) => toast.show(e.message)); }, [id, toast.show]);
  if (!s) return <div className="card card-pad muted">Đang tải…</div>;
  const submit = async () => {
    setBusy(true);
    try {
      const r: any = await api(`/admin/submissions/${id}/grade`, { body: { rubricScores: Object.fromEntries(s.rubric.map((c: any) => [c.id, Number(scores[c.id] || 0)])), feedback: fb } });
      await onDone(`Đã chấm bài tập: ${r.scorePercent}%, ${r.passed ? 'đạt' : 'chưa đạt'}`);
    } catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>{s.lesson}: {s.learner?.fullName}</h3><span className="small muted">Nộp {dateTime(s.submittedAt)} · điểm đạt {s.passPercent}%</span></div>
      <div className="card-body stack">
        <SubmissionView s={s} scores={scores} setScores={setScores} />
        <div className="field"><label className="label" htmlFor="sfb">Nhận xét cho học viên</label><textarea id="sfb" className="input textarea" rows={3} value={fb} onChange={(e) => setFb(e.target.value)} /></div>
        <div className="row"><button className="btn" disabled={busy || s.rubric.some((r: any) => scores[r.id] === undefined || scores[r.id] === '')} onClick={submit}>Lưu điểm</button><span className="small muted">Cần cho điểm đủ mọi tiêu chí.</span></div>
      </div>
    </div>
  );
}

function AppealPanel({ id, onDone, toast }: any) {
  const [ap, setAp] = useState<any>(null);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [resp, setResp] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/admin/appeals/${id}`).then((x: any) => {
      setAp(x);
      // Điền sẵn điểm hiện có để chỉ cần sửa câu hay tiêu chí cần chấm lại
      if (x.itemType === 'attempt') setScores(Object.fromEntries(Object.entries(x.item.itemScores ?? {}).map(([k, v]: any) => [k, String(v.earned)])));
      else setScores(Object.fromEntries(Object.entries(x.item.rubricScores ?? {}).map(([k, v]: any) => [k, String(v)])));
    }).catch((e) => toast.show(e.message));
  }, [id, toast.show]);
  if (!ap) return <div className="card card-pad muted">Đang tải…</div>;
  const resolve = async (decision: 'ACCEPTED' | 'REJECTED') => {
    setBusy(true);
    try {
      const body: any = { decision, response: resp };
      if (decision === 'ACCEPTED') body.scores = Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, Number(v || 0)]));
      const r: any = await api(`/admin/appeals/${id}/resolve`, { body });
      await onDone(decision === 'ACCEPTED' ? `Đã chấp nhận phúc khảo: ${r.oldScore}% thành ${r.newScore}%` : 'Đã từ chối phúc khảo, giữ nguyên điểm');
    } catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>Phúc khảo: {ap.item.lesson}, {ap.item.learner?.fullName}</h3><span className="tag tag-warn">Điểm hiện tại {ap.oldScore}%</span></div>
      <div className="card-body stack">
        <div className="notice notice-info"><b>Lý do học viên nêu:</b> <span style={{ whiteSpace: 'pre-wrap' }}>{ap.reason}</span></div>
        {ap.item.feedback && <div className="small"><span className="muted">Nhận xét lần chấm trước: </span>{ap.item.feedback}</div>}
        {ap.itemType === 'attempt' ? <AttemptItems a={ap.item} scores={scores} setScores={setScores} editAll /> : <SubmissionView s={ap.item} scores={scores} setScores={setScores} />}
        <div className="field"><label className="label" htmlFor="ar">Trả lời học viên</label><textarea id="ar" className="input textarea" rows={3} value={resp} onChange={(e) => setResp(e.target.value)} placeholder="Giải thích vì sao giữ hay sửa điểm" /></div>
        <div className="row">
          <button className="btn" disabled={busy || resp.trim().length < 2} onClick={() => resolve('ACCEPTED')}>Chấp nhận, lưu điểm mới</button>
          <button className="btn btn-secondary" disabled={busy || resp.trim().length < 2} onClick={() => resolve('REJECTED')}>Từ chối, giữ điểm</button>
        </div>
        <p className="small muted">Điểm cũ và điểm mới được lưu cùng yêu cầu và trong nhật ký thao tác.</p>
      </div>
    </div>
  );
}
