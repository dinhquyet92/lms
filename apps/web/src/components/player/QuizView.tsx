'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CircleCheck, CircleX, ClipboardCheck, Hourglass, RotateCcw } from 'lucide-react';
import { clock, dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';
import { Appeal } from './Appeal';

const HINT: Record<string, string> = {
  MULTIPLE: 'Chọn tất cả ý đúng', FILL_BLANK: 'Gõ câu trả lời vào ô trống', MATCHING: 'Chọn vế ghép đúng cho từng dòng',
  ORDERING: 'Dùng nút mũi tên để xếp đúng thứ tự', SHORT_ANSWER: 'Giảng viên chấm câu này sau khi bạn nộp', TRUE_FALSE: 'Chọn Đúng hoặc Sai',
};

/** Chữ có thể kèm công thức: máy chủ gửi `html` (do KaTeX dựng, văn bản thường đã thoát ký tự) khi chữ có `$...$`. */
function Rich({ text, html }: { text: string; html?: string | null }) {
  return html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <>{text}</>;
}

/** Một câu hỏi: ô trả lời theo loại câu; sau khi nộp thì hiện điểm, đáp án và giải thích. */
function Question({ q, i, value, set, graded, score }: { q: any; i: number; value: string[]; set: (v: string[]) => void; graded: boolean; score?: any }) {
  const opt = (id: string) => q.options.find((o: any) => o.id === id)?.text ?? '';
  const order: string[] = value.length === q.options.length ? value : q.options.map((o: any) => o.id);
  const move = (k: number, d: number) => { const o = [...order]; [o[k], o[k + d]] = [o[k + d], o[k]]; set(o); };
  const pairs = new Map(value.map((p) => p.split(':') as [string, string]));
  const idp = `q${i + 1}`;
  return (
    <fieldset className="quiz-q" aria-labelledby={`${idp}-t`}>
      <div className="spread">
        <div className="strong" id={`${idp}-t`}>Câu {i + 1}. <Rich text={q.text} html={q.textHtml} /></div>
        {graded && score && (score.pending ? <span className="tag tag-warn">Chờ chấm</span>
          : <span className={`tag ${score.earned >= score.max ? 'tag-ok' : score.earned > 0 ? 'tag-warn' : 'tag-bad'}`}>{score.earned}/{score.max} điểm</span>)}
      </div>
      {!graded && HINT[q.kind] && <div className="tiny muted" style={{ marginTop: 2 }}>{HINT[q.kind]}</div>}

      {(q.kind === 'SINGLE' || q.kind === 'MULTIPLE' || q.kind === 'TRUE_FALSE') && q.options.map((o: any) => {
        const multi = q.kind === 'MULTIPLE';
        const sel = value.includes(o.id);
        const cls = graded ? (q.correct?.includes(o.id) ? 'right' : sel ? 'wrong' : '') : '';
        return (
          <label key={o.id} className={`quiz-opt ${cls}`}>
            <input type={multi ? 'checkbox' : 'radio'} name={q.id} checked={sel} disabled={graded} onChange={() => set(multi ? (sel ? value.filter((x) => x !== o.id) : [...value, o.id]) : [o.id])} />
            <span><Rich text={o.text} html={o.html} /></span>
          </label>
        );
      })}

      {q.kind === 'FILL_BLANK' && <>
        <input className="input" style={{ marginTop: 10, maxWidth: 420 }} aria-label={`Câu trả lời câu ${i + 1}`} value={value[0] ?? ''} disabled={graded} onChange={(e) => set([e.target.value])} />
        {graded && <p className="small" style={{ marginTop: 6 }}>Đáp án được chấp nhận: <b>{q.correct?.join(', ')}</b></p>}
      </>}

      {q.kind === 'SHORT_ANSWER' && <>
        <textarea className="input textarea" rows={4} style={{ marginTop: 10 }} aria-label={`Bài làm câu ${i + 1}`} value={value[0] ?? ''} disabled={graded} maxLength={5000} onChange={(e) => set([e.target.value])} />
        {graded && q.sampleAnswer && !score?.pending && <p className="small" style={{ marginTop: 6 }}><span className="muted">Bài mẫu: </span><Rich text={q.sampleAnswer} html={q.sampleAnswerHtml} /></p>}
      </>}

      {q.kind === 'MATCHING' && (
        <div className="stack" style={{ gap: 8, marginTop: 10 }}>
          {q.lefts.map((l: any, k: number) => {
            const mine = pairs.get(l.id) ?? '';
            const ok = graded && mine === l.id;
            return (
              <div key={l.id} className="row" style={{ flexWrap: 'wrap' }}>
                <label htmlFor={`${idp}-m${k}`} style={{ minWidth: 160 }}><Rich text={l.text} html={l.html} /></label>
                <select id={`${idp}-m${k}`} className={`input ${graded ? (ok ? 'right' : 'wrong') : ''}`} style={{ maxWidth: 320 }} value={mine} disabled={graded}
                  onChange={(e) => { const m = new Map(pairs); if (e.target.value) m.set(l.id, e.target.value); else m.delete(l.id); set([...m].map(([a, b]) => `${a}:${b}`)); }}>
                  <option value="">Chọn vế ghép</option>
                  {q.options.map((o: any) => <option key={o.id} value={o.id}>{o.text}</option>)}
                </select>
                {graded && !ok && <span className="small">Đúng là: <b>{opt(l.id)}</b></span>}
              </div>
            );
          })}
        </div>
      )}

      {q.kind === 'ORDERING' && (
        <ol className="stack" style={{ gap: 6, marginTop: 10, paddingLeft: 0, listStyle: 'none' }}>
          {order.map((id, k) => (
            <li key={id} className={`quiz-opt ${graded ? (q.correct?.[k] === id ? 'right' : 'wrong') : ''}`} style={{ cursor: 'default' }}>
              <span className="num muted">{k + 1}.</span><span className="grow"><Rich text={opt(id)} html={q.options.find((o: any) => o.id === id)?.html} /></span>
              {!graded && <>
                <button type="button" className="icon-btn" aria-label={`Đưa "${opt(id)}" lên`} disabled={k === 0} onClick={() => move(k, -1)}><ArrowUp size={16} /></button>
                <button type="button" className="icon-btn" aria-label={`Đưa "${opt(id)}" xuống`} disabled={k === order.length - 1} onClick={() => move(k, 1)}><ArrowDown size={16} /></button>
              </>}
            </li>
          ))}
          {graded && <li className="small">Thứ tự đúng: {q.correct?.map(opt).join(' → ')}</li>}
        </ol>
      )}
      {graded && q.explanation && <p className="small sub" style={{ marginTop: 10 }}><Rich text={q.explanation} html={q.explanationHtml} /></p>}
    </fieldset>
  );
}

/** Bài kiểm tra: giờ tính ở máy chủ, câu trả lời tự lưu, nộp lũy đẳng. Đáp án chỉ hiện sau khi nộp. */
export function QuizView({ slug, lesson, onPassed, next }: { slug: string; lesson: any; onPassed: () => void; next: any }) {
  const q = lesson.quiz;
  const [att, setAtt] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const skew = useRef(0);
  const saveTimer = useRef<any>(null);

  const open = useCallback((a: any) => {
    // Câu sắp xếp: thứ tự ban đầu (đã trộn) cũng là một câu trả lời
    const init: Record<string, string[]> = { ...(a.answers ?? {}) };
    for (const x of a.questions) if (x.kind === 'ORDERING' && !init[x.id]?.length) init[x.id] = x.options.map((o: any) => o.id);
    setAtt(a); setAnswers(init);
    skew.current = new Date(a.serverNow).getTime() - Date.now();
  }, []);
  useEffect(() => { if (q.openAttemptId) api(`/learn/attempts/${q.openAttemptId}`).then(open); }, [q.openAttemptId, open]);

  const submit = useCallback(async (final = answers) => {
    if (!att || att.submittedAt) return;
    setBusy(true);
    try {
      clearTimeout(saveTimer.current);
      const r = await api(`/learn/attempts/${att.id}/submit`, { body: { answers: final } });
      setAtt(r);
      if (r.passed) onPassed();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }, [att, answers, onPassed]);

  useEffect(() => {
    if (!att || att.submittedAt) return;
    const tick = () => {
      const s = Math.max(0, Math.floor((new Date(att.deadlineAt).getTime() - (Date.now() + skew.current)) / 1000));
      setLeft(s);
      if (s === 0) void submit();
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [att, submit]);

  const setAns = (qid: string, v: string[]) => {
    const nextA = { ...answers, [qid]: v };
    setAnswers(nextA);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => api(`/learn/attempts/${att.id}`, { method: 'PATCH', body: { answers: nextA } }).catch(() => {}), 600);
  };
  const start = async () => {
    setErr(null); setBusy(true);
    try { open(await api(`/learn/${slug}/lessons/${lesson.id}/attempts`, { method: 'POST' })); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const view = async (id: string) => { setErr(null); try { open(await api(`/learn/attempts/${id}`)); } catch (e: any) { setErr(e.message); } };

  if (!att) {
    const remain = q.maxAttempts - q.used;
    return (
      <div className="stack-lg">
        <ClipboardCheck size={36} color="var(--brand)" aria-hidden="true" />
        <h2 style={{ fontSize: 28 }}>{lesson.title}</h2>
        <div className="card card-pad">
          <dl className="kv"><dt>Số câu</dt><dd>{q.questionCount}</dd><dt>Thời gian</dt><dd>{Math.round(q.timeLimitSec / 60)} phút{q.extraTimePercent > 0 && ` (đã cộng thêm ${q.extraTimePercent}%)`}</dd><dt>Điểm đạt</dt><dd>{q.passPercent}%</dd><dt>Số lượt</dt><dd>Còn {remain}/{q.maxAttempts} lượt</dd>{q.used > 0 && <><dt>Điểm cao nhất</dt><dd>{q.best}%</dd></>}</dl>
        </div>
        {q.passed ? <div className="notice notice-ok"><CircleCheck size={18} />Bạn đã đạt bài kiểm tra này.</div> : null}
        {q.pendingReview && <div className="notice notice-info"><Hourglass size={18} />Bài làm của bạn có câu tự luận đang chờ giảng viên chấm. Điểm hiện ở đây sau khi chấm xong.</div>}
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div className="row">
          {remain > 0 && !q.passed && !q.pendingReview && <button className="btn btn-lg" disabled={busy} onClick={start}>{q.used ? 'Làm lại' : 'Bắt đầu làm bài'}</button>}
          {q.passed && next && <Link href={`/learn/${slug}?lesson=${next.id}`} className="btn btn-lg">Bài tiếp theo <ArrowRight size={18} /></Link>}
        </div>
        {q.history.length > 0 && (
          <div><h3 style={{ marginBottom: 8, fontSize: 16 }}>Các lượt đã làm</h3>
            <table className="table"><tbody>{q.history.map((h: any) => (
              <tr key={h.id}><td>{dateTime(h.submittedAt)}</td>
                <td className="num">{h.needsReview ? 'Chờ chấm' : `${h.scorePercent}%`}</td>
                <td>{h.needsReview ? <span className="tag tag-warn">Chờ chấm</span> : h.passed ? <span className="tag tag-ok">Đạt</span> : <span className="tag">Chưa đạt</span>}</td>
                <td className="right"><button className="btn btn-text btn-sm" onClick={() => view(h.id)}>Xem bài làm</button></td></tr>
            ))}</tbody></table>
          </div>
        )}
      </div>
    );
  }

  const graded = !!att.submittedAt;
  return (
    <div className="stack-lg">
      <div className="spread">
        <h2 style={{ fontSize: 24 }}>{lesson.title}</h2>
        {!graded && <span className="timer" role="timer" aria-label={`Còn ${clock(left)}`} style={{ color: left < 60 ? 'var(--bad)' : undefined }}>{clock(left)}</span>}
      </div>
      {/* Báo trước khi hết giờ cho người dùng trình đọc màn hình (WCAG 2.2.1) */}
      {!graded && <span className="sr-only" role="status">{left > 0 && left <= 60 ? 'Còn dưới 1 phút, bài sẽ tự nộp khi hết giờ' : left > 0 && left <= 300 ? 'Còn dưới 5 phút làm bài' : ''}</span>}
      {graded && (att.needsReview ? (
        <div className="notice notice-info" role="status"><Hourglass size={18} /><span>Đã nộp. Bài có câu tự luận nên giảng viên sẽ chấm rồi báo điểm. Các câu trắc nghiệm đã có điểm bên dưới.</span></div>
      ) : (
        <div className={`notice ${att.passed ? 'notice-ok' : 'notice-warn'}`} role="status">
          {att.passed ? <CircleCheck size={18} /> : <CircleX size={18} />}
          <span>Bạn được <b>{att.scorePercent}%</b> (cần {att.passPercent}%). {att.passed ? 'Đã đạt, bài này được tính là hoàn thành.' : 'Chưa đạt. Xem lại đáp án bên dưới rồi làm lại.'}</span>
        </div>
      ))}
      {graded && att.feedback && <div className="card card-pad"><div className="label">Nhận xét của giảng viên</div><p style={{ whiteSpace: 'pre-wrap' }}>{att.feedback}</p></div>}
      {att.questions.map((qq: any, i: number) => (
        <Question key={qq.id} q={qq} i={i} value={answers[qq.id] ?? []} set={(v) => setAns(qq.id, v)} graded={graded} score={att.itemScores?.[qq.id]} />
      ))}
      {graded && !att.needsReview && <Appeal kind="attempts" id={att.id} appeal={att.appeal} onSent={(ap) => setAtt({ ...att, appeal: ap })} />}
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      <div className="row">
        {!graded ? <button className="btn btn-lg" disabled={busy} onClick={() => submit()}>Nộp bài</button> : (
          <>
            <button className="btn btn-lg btn-secondary" onClick={() => { setAtt(null); window.location.reload(); }}><RotateCcw size={18} />Quay lại</button>
            {att.passed && next && <Link href={`/learn/${slug}?lesson=${next.id}`} className="btn btn-lg">Bài tiếp theo <ArrowRight size={18} /></Link>}
          </>
        )}
        {!graded && <span className="small muted">Câu trả lời được lưu tự động</span>}
      </div>
    </div>
  );
}
