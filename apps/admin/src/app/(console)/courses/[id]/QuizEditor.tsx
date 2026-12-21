'use client';
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { blank, DIFF, fromServer, type Q, QuestionFields, toServer } from './Question';

type Rule = { tag: string; difficulty: string; count: string };

export function QuizEditor({ lesson, courseId, call, busy }: any) {
  const qz = lesson.quiz ?? { passPercent: 70, timeLimitSec: 600, maxAttempts: 3, questions: [], drawRules: [] };
  const [cfg, setCfg] = useState<Record<string, any>>({
    passPercent: qz.passPercent, minutes: Math.round(qz.timeLimitSec / 60), maxAttempts: qz.maxAttempts,
    shuffleQuestions: !!qz.shuffleQuestions, shuffleOptions: !!qz.shuffleOptions, partialCredit: !!qz.partialCredit,
  });
  const [qs, setQs] = useState<Q[]>(qz.questions.map(fromServer));
  const [rules, setRules] = useState<Rule[]>((qz.drawRules ?? []).map((r: any) => ({ tag: r.tag ?? '', difficulty: r.difficulty ? String(r.difficulty) : '', count: String(r.count) })));
  const [bank, setBank] = useState<{ questions: any[]; tags: string[] } | null>(null);
  useEffect(() => { api(`/admin/courses/${courseId}/bank`).then(setBank).catch(() => setBank({ questions: [], tags: [] })); }, [courseId]);
  const avail = (r: Rule) => bank?.questions.filter((q) => (!r.tag || q.tags.includes(r.tag)) && (!r.difficulty || q.difficulty === Number(r.difficulty))).length ?? 0;
  const drawn = rules.reduce((s, r) => s + Number(r.count || 0), 0);
  const save = () => call(`/admin/lessons/${lesson.id}/quiz`, 'PUT', {
    passPercent: Number(cfg.passPercent), timeLimitSec: Number(cfg.minutes) * 60, maxAttempts: Number(cfg.maxAttempts),
    shuffleQuestions: cfg.shuffleQuestions, shuffleOptions: cfg.shuffleOptions, partialCredit: cfg.partialCredit,
    drawRules: rules.filter((r) => Number(r.count) > 0).map((r) => ({ ...(r.tag ? { tag: r.tag } : {}), ...(r.difficulty ? { difficulty: Number(r.difficulty) } : {}), count: Number(r.count) })),
    questions: qs.map(toServer),
  }, 'Đã lưu bài kiểm tra');
  const num = (k: string, label: string, min: number, max: number) => (
    <div className="field" style={{ margin: 0 }}><label className="label" htmlFor={`qz-${k}`}>{label}</label><input id={`qz-${k}`} className="input input-sm num" style={{ width: 100 }} type="number" min={min} max={max} value={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })} /></div>
  );
  const flag = (k: string, label: string) => <label className="check"><input type="checkbox" checked={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: e.target.checked })} /> {label}</label>;
  const manual = qs.some((q) => q.kind === 'SHORT_ANSWER');
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head"><h3>Cài đặt bài kiểm tra</h3><button className="btn" disabled={busy} onClick={save}>Lưu bài kiểm tra</button></div>
        <div className="card-body stack">
          <div className="row">{num('passPercent', 'Điểm đạt (%)', 0, 100)}{num('minutes', 'Thời gian (phút)', 1, 240)}{num('maxAttempts', 'Số lần làm', 1, 20)}</div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {flag('shuffleQuestions', 'Xáo thứ tự câu hỏi')}
            {flag('shuffleOptions', 'Xáo thứ tự lựa chọn')}
            {flag('partialCredit', 'Cho điểm từng phần (câu nhiều đáp án, ghép đôi)')}
          </div>
          {manual && <div className="notice notice-info">Đề có câu tự luận. Điểm của học viên hiện sau khi bạn chấm ở trang Chấm bài.</div>}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Rút câu từ ngân hàng ({drawn} câu)</h3></div>
        <div className="card-body stack">
          <p className="small muted">Mỗi học viên nhận các câu khác nhau, rút ngẫu nhiên theo nhãn và độ khó. Soạn ngân hàng ở thẻ Ngân hàng câu hỏi của khóa.</p>
          {rules.map((r, i) => (
            <div className="row" key={i}>
              <select className="input input-sm" aria-label={`Nhãn của quy tắc ${i + 1}`} value={r.tag} onChange={(e) => setRules(rules.map((x, k) => (k === i ? { ...x, tag: e.target.value } : x)))}>
                <option value="">Mọi nhãn</option>
                {bank?.tags.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select className="input input-sm" aria-label={`Độ khó của quy tắc ${i + 1}`} value={r.difficulty} onChange={(e) => setRules(rules.map((x, k) => (k === i ? { ...x, difficulty: e.target.value } : x)))}>
                <option value="">Mọi độ khó</option>{[1, 2, 3].map((d) => <option key={d} value={d}>{DIFF[d]}</option>)}
              </select>
              <label className="row-sm small">Số câu <input className="input input-sm num" style={{ width: 70 }} type="number" min={1} max={50} value={r.count} aria-label={`Số câu rút của quy tắc ${i + 1}`} onChange={(e) => setRules(rules.map((x, k) => (k === i ? { ...x, count: e.target.value } : x)))} /></label>
              <span className={`small ${avail(r) < Number(r.count || 0) ? 'text-danger' : 'muted'}`}>Ngân hàng có {avail(r)} câu phù hợp</span>
              <button className="icon-btn" aria-label={`Bỏ quy tắc ${i + 1}`} title="Bỏ quy tắc" onClick={() => setRules(rules.filter((_, k) => k !== i))}><Trash2 size={15} /></button>
            </div>
          ))}
          <div><button className="btn btn-secondary btn-sm" disabled={!bank?.questions.length} onClick={() => setRules([...rules, { tag: '', difficulty: '', count: '5' }])}><Plus size={14} />Thêm quy tắc rút đề</button>
            {bank && !bank.questions.length && <span className="small muted" style={{ marginLeft: 10 }}>Ngân hàng của khóa chưa có câu nào.</span>}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Câu hỏi cố định ({qs.length})</h3></div>
        <div className="card-body stack">
          {qs.map((q, i) => <QuestionFields key={q.id ?? i} q={q} n={String(i + 1)} showMeta={false} onChange={(v) => setQs(qs.map((x, k) => (k === i ? v : x)))} onRemove={() => setQs(qs.filter((_, k) => k !== i))} />)}
          <button className="btn btn-secondary" onClick={() => setQs([...qs, blank()])}><Plus size={16} />Thêm câu hỏi</button>
          <p className="small muted">Đề gồm {qs.length} câu cố định và {drawn} câu rút từ ngân hàng. Chấm điểm và tính giờ ở máy chủ; đáp án không gửi về trình duyệt trước khi nộp bài.</p>
        </div>
      </div>
    </div>
  );
}
