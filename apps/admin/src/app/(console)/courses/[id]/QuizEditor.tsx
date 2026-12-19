'use client';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

type Q = { kind: 'SINGLE' | 'MULTIPLE'; text: string; options: { id: string; text: string }[]; correct: string[]; explanation: string };
const oid = () => Math.random().toString(36).slice(2, 8);

export function QuizEditor({ lesson, call, busy }: any) {
  const qz = lesson.quiz ?? { passPercent: 70, timeLimitSec: 600, maxAttempts: 3, questions: [] };
  const [cfg, setCfg] = useState<Record<string, any>>({ passPercent: qz.passPercent, minutes: Math.round(qz.timeLimitSec / 60), maxAttempts: qz.maxAttempts });
  const [qs, setQs] = useState<Q[]>(qz.questions.map((q: any) => ({ kind: q.kind, text: q.text, options: q.options, correct: q.correct, explanation: q.explanation ?? '' })));
  const upd = (i: number, p: Partial<Q>) => setQs(qs.map((q, k) => (k === i ? { ...q, ...p } : q)));
  const toggle = (i: number, id: string) => {
    const q = qs[i];
    upd(i, { correct: q.kind === 'SINGLE' ? [id] : q.correct.includes(id) ? q.correct.filter((c) => c !== id) : [...q.correct, id] });
  };
  const save = () => call(`/admin/lessons/${lesson.id}/quiz`, 'PUT', {
    passPercent: Number(cfg.passPercent), timeLimitSec: Number(cfg.minutes) * 60, maxAttempts: Number(cfg.maxAttempts),
    questions: qs.map((q) => ({ ...q, options: q.options.filter((o) => o.text.trim()) })),
  }, 'Đã lưu bài kiểm tra');
  return (
    <div className="card">
      <div className="card-head"><h3>Câu hỏi ({qs.length})</h3><button className="btn" disabled={busy} onClick={save}>Lưu bài kiểm tra</button></div>
      <div className="card-body stack">
        <div className="row">
          <div className="field" style={{ margin: 0 }}><label className="label">Điểm đạt (%)</label><input className="input input-sm num" style={{ width: 100 }} type="number" min={0} max={100} value={cfg.passPercent} onChange={(e) => setCfg({ ...cfg, passPercent: e.target.value })} /></div>
          <div className="field" style={{ margin: 0 }}><label className="label">Thời gian (phút)</label><input className="input input-sm num" style={{ width: 100 }} type="number" min={1} max={240} value={cfg.minutes} onChange={(e) => setCfg({ ...cfg, minutes: e.target.value })} /></div>
          <div className="field" style={{ margin: 0 }}><label className="label">Số lần làm</label><input className="input input-sm num" style={{ width: 100 }} type="number" min={1} max={20} value={cfg.maxAttempts} onChange={(e) => setCfg({ ...cfg, maxAttempts: e.target.value })} /></div>
        </div>
        {qs.map((q, i) => (
          <div className="q-card" key={i}>
            <div className="spread">
              <b>Câu {i + 1}</b>
              <div className="row-sm">
                <select className="input input-sm" value={q.kind} onChange={(e) => upd(i, { kind: e.target.value as any, correct: q.correct.slice(0, 1) })}><option value="SINGLE">Một đáp án</option><option value="MULTIPLE">Nhiều đáp án</option></select>
                <button className="icon-btn" title="Xóa câu" onClick={() => setQs(qs.filter((_, k) => k !== i))}><Trash2 size={16} /></button>
              </div>
            </div>
            <textarea className="input textarea" rows={2} style={{ marginTop: 10 }} placeholder="Nội dung câu hỏi" value={q.text} onChange={(e) => upd(i, { text: e.target.value })} />
            {q.options.map((o) => (
              <div className="opt" key={o.id}>
                <input type={q.kind === 'SINGLE' ? 'radio' : 'checkbox'} name={`q${i}`} checked={q.correct.includes(o.id)} onChange={() => toggle(i, o.id)} title="Đáp án đúng" />
                <input className="input grow" value={o.text} placeholder="Lựa chọn" onChange={(e) => upd(i, { options: q.options.map((x) => (x.id === o.id ? { ...x, text: e.target.value } : x)) })} />
                <button className="icon-btn" title="Bỏ lựa chọn" onClick={() => upd(i, { options: q.options.filter((x) => x.id !== o.id), correct: q.correct.filter((c) => c !== o.id) })}><Trash2 size={15} /></button>
              </div>
            ))}
            <button className="btn btn-text btn-sm" style={{ marginTop: 8 }} onClick={() => upd(i, { options: [...q.options, { id: oid(), text: '' }] })}><Plus size={14} />Thêm lựa chọn</button>
            <input className="input input-sm" style={{ marginTop: 8 }} placeholder="Giải thích hiện sau khi nộp bài (không bắt buộc)" value={q.explanation} onChange={(e) => upd(i, { explanation: e.target.value })} />
          </div>
        ))}
        <button className="btn btn-secondary" onClick={() => setQs([...qs, { kind: 'SINGLE', text: '', options: [{ id: oid(), text: '' }, { id: oid(), text: '' }], correct: [], explanation: '' }])}><Plus size={16} />Thêm câu hỏi</button>
        <p className="small muted">Chấm điểm và tính giờ ở máy chủ. Đáp án đúng không gửi về trình duyệt trước khi học viên nộp bài.</p>
      </div>
    </div>
  );
}
