'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, CircleCheck, CircleX, ClipboardCheck, RotateCcw } from 'lucide-react';
import { clock, dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';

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
    setAtt(a); setAnswers(a.answers ?? {});
    skew.current = new Date(a.serverNow).getTime() - Date.now();
  }, []);
  useEffect(() => { if (q.openAttemptId) api(`/learn/attempts/${q.openAttemptId}`).then(open); }, [q.openAttemptId, open]);

  const submit = useCallback(async (final = answers) => {
    if (!att || att.submittedAt) return;
    setBusy(true);
    try {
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

  const choose = (qid: string, oid: string, multi: boolean) => {
    const cur = answers[qid] ?? [];
    const nextA = { ...answers, [qid]: multi ? (cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid]) : [oid] };
    setAnswers(nextA);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => api(`/learn/attempts/${att.id}`, { method: 'PATCH', body: { answers: nextA } }).catch(() => {}), 600);
  };
  const start = async () => {
    setErr(null); setBusy(true);
    try { open(await api(`/learn/${slug}/lessons/${lesson.id}/attempts`, { method: 'POST' })); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!att) {
    const remain = q.maxAttempts - q.used;
    return (
      <div className="stack-lg">
        <ClipboardCheck size={36} color="var(--brand)" />
        <h2 style={{ fontSize: 28 }}>{lesson.title}</h2>
        <div className="card card-pad">
          <dl className="kv"><dt>Số câu</dt><dd>{q.questionCount}</dd><dt>Thời gian</dt><dd>{Math.round(q.timeLimitSec / 60)} phút</dd><dt>Điểm đạt</dt><dd>{q.passPercent}%</dd><dt>Số lượt</dt><dd>Còn {remain}/{q.maxAttempts} lượt</dd>{q.used > 0 && <><dt>Điểm cao nhất</dt><dd>{q.best}%</dd></>}</dl>
        </div>
        {q.passed ? <div className="notice notice-ok"><CircleCheck size={18} />Bạn đã đạt bài kiểm tra này.</div> : null}
        {err && <div className="notice notice-bad">{err}</div>}
        <div className="row">
          {remain > 0 && !q.passed && <button className="btn btn-lg" disabled={busy} onClick={start}>{q.used ? 'Làm lại' : 'Bắt đầu làm bài'}</button>}
          {q.passed && next && <Link href={`/learn/${slug}?lesson=${next.id}`} className="btn btn-lg">Bài tiếp theo <ArrowRight size={18} /></Link>}
        </div>
        {q.history.length > 0 && (
          <div><h4 style={{ marginBottom: 8 }}>Các lượt đã làm</h4>
            <table className="table"><tbody>{q.history.map((h: any) => <tr key={h.id}><td>{dateTime(h.submittedAt)}</td><td className="num">{h.scorePercent}%</td><td>{h.passed ? <span className="tag tag-ok">Đạt</span> : <span className="tag">Chưa đạt</span>}</td></tr>)}</tbody></table>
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
        {!graded && <span className="timer" style={{ color: left < 60 ? 'var(--bad)' : undefined }}>{clock(left)}</span>}
      </div>
      {graded && (
        <div className={`notice ${att.passed ? 'notice-ok' : 'notice-warn'}`}>
          {att.passed ? <CircleCheck size={18} /> : <CircleX size={18} />}
          <span>Bạn được <b>{att.scorePercent}%</b> (cần {att.passPercent}%). {att.passed ? 'Đã đạt, bài này được tính là hoàn thành.' : 'Chưa đạt. Xem lại đáp án bên dưới rồi làm lại.'}</span>
        </div>
      )}
      {att.questions.map((qq: any, i: number) => {
        const multi = qq.kind === 'MULTIPLE';
        const mine = answers[qq.id] ?? [];
        return (
          <div key={qq.id} className="quiz-q">
            <div className="strong">Câu {i + 1}. {qq.text}</div>
            {multi && <div className="tiny muted" style={{ marginTop: 2 }}>Chọn tất cả ý đúng</div>}
            {qq.options.map((o: any) => {
              const sel = mine.includes(o.id);
              const cls = graded ? (qq.correct.includes(o.id) ? 'right' : sel ? 'wrong' : '') : '';
              return (
                <label key={o.id} className={`quiz-opt ${cls}`}>
                  <input type={multi ? 'checkbox' : 'radio'} name={qq.id} checked={sel} disabled={graded} onChange={() => choose(qq.id, o.id, multi)} />
                  <span>{o.text}</span>
                </label>
              );
            })}
            {graded && qq.explanation && <p className="small sub" style={{ marginTop: 10 }}>{qq.explanation}</p>}
          </div>
        );
      })}
      {err && <div className="notice notice-bad">{err}</div>}
      <div className="row">
        {!graded ? <button className="btn btn-lg" disabled={busy} onClick={() => submit()}>Nộp bài</button> : (
          <>
            {!att.passed && <button className="btn btn-lg" onClick={() => { setAtt(null); window.location.reload(); }}><RotateCcw size={18} />Quay lại</button>}
            {att.passed && next && <Link href={`/learn/${slug}?lesson=${next.id}`} className="btn btn-lg">Bài tiếp theo <ArrowRight size={18} /></Link>}
          </>
        )}
        {!graded && <span className="small muted">Câu trả lời được lưu tự động</span>}
      </div>
    </div>
  );
}
