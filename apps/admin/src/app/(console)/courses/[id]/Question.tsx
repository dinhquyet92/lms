'use client';
import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';

export type Opt = { id: string; text: string };
export type Q = { id?: string; kind: string; text: string; options: Opt[]; correct: string[]; data: any; explanation: string; points: number; tags: string[]; difficulty: number };

export const KIND_NAMES: Record<string, string> = {
  SINGLE: 'Một đáp án', MULTIPLE: 'Nhiều đáp án', TRUE_FALSE: 'Đúng hoặc sai', FILL_BLANK: 'Điền khuyết',
  MATCHING: 'Ghép đôi', ORDERING: 'Sắp xếp thứ tự', SHORT_ANSWER: 'Tự luận ngắn (chấm tay)',
};
export const DIFF = ['', 'Dễ', 'Vừa', 'Khó'];
export const oid = () => Math.random().toString(36).slice(2, 8);

export function blank(kind = 'SINGLE'): Q {
  const two = () => [{ id: oid(), text: '' }, { id: oid(), text: '' }];
  const base = { text: '', explanation: '', points: 1, tags: [], difficulty: 2, data: {}, correct: [] as string[] };
  if (kind === 'TRUE_FALSE') return { ...base, kind, options: [], correct: ['true'] };
  if (kind === 'FILL_BLANK') return { ...base, kind, options: [], correct: [''], data: { ignoreAccents: false } };
  if (kind === 'SHORT_ANSWER') return { ...base, kind, options: [], data: { sampleAnswer: '' } };
  if (kind === 'MATCHING') { const ids = [oid(), oid()]; return { ...base, kind, options: ids.map((id) => ({ id, text: '' })), data: { lefts: ids.map((id) => ({ id, text: '' })) } }; }
  return { ...base, kind, options: two() };
}

export function fromServer(q: any): Q {
  return { id: q.id, kind: q.kind, text: q.text, options: q.options ?? [], correct: q.correct ?? [], data: q.data ?? {}, explanation: q.explanation ?? '', points: q.points ?? 1, tags: q.tags ?? [], difficulty: q.difficulty ?? 2 };
}

/** Bỏ dòng trống trước khi gửi lên máy chủ. */
export function toServer(q: Q) {
  if (q.kind === 'MATCHING') {
    const keep = q.data.lefts.map((l: Opt) => l.id).filter((id: string) => (q.data.lefts.find((l: Opt) => l.id === id)?.text.trim() || q.options.find((o) => o.id === id)?.text.trim()));
    return { ...q, options: q.options.filter((o) => keep.includes(o.id)), data: { lefts: q.data.lefts.filter((l: Opt) => keep.includes(l.id)) } };
  }
  if (q.kind === 'FILL_BLANK') return { ...q, correct: q.correct.map((c) => c.trim()).filter(Boolean) };
  if (q.kind === 'ORDERING') { const o = q.options.filter((x) => x.text.trim()); return { ...q, options: o, correct: o.map((x) => x.id) }; }
  return { ...q, options: q.options.filter((o) => o.text.trim()) };
}

/** Xem trước công thức `$...$` trong câu hỏi và giải thích, bằng đúng bộ dựng của trang làm bài. */
function FormulaPreview({ text, label }: { text: string; label: string }) {
  const [html, setHtml] = useState<string | null | undefined>(undefined);
  if (!text.includes('$')) return null;
  const show = async () => { try { setHtml((await api<{ html: string | null }>('/admin/markdown/preview-inline', { body: { body: text } })).html); } catch { setHtml(null); } };
  return (
    <div className="hint" style={{ marginTop: 4 }}>
      <button type="button" className="btn btn-text btn-sm" onClick={() => void show()}>Xem trước công thức: {label}</button>
      {html === null && <span> Không có công thức hợp lệ.</span>}
      {html && <div className="prose md-preview" aria-live="polite" dangerouslySetInnerHTML={{ __html: html }} />}
    </div>
  );
}

/** Phần soạn một câu hỏi. n là số thứ tự để đặt tên nhóm nút chọn. */
export function QuestionFields({ q, n, onChange, onRemove, showMeta = true }: { q: Q; n: string; onChange: (q: Q) => void; onRemove?: () => void; showMeta?: boolean }) {
  const set = (p: Partial<Q>) => onChange({ ...q, ...p });
  const setOpt = (id: string, text: string) => set({ options: q.options.map((o) => (o.id === id ? { ...o, text } : o)) });
  const delOpt = (id: string) => set({ options: q.options.filter((o) => o.id !== id), correct: q.correct.filter((c) => c !== id) });
  const toggle = (id: string) => set({ correct: q.kind === 'SINGLE' ? [id] : q.correct.includes(id) ? q.correct.filter((c) => c !== id) : [...q.correct, id] });
  const moveOpt = (i: number, d: number) => { const o = [...q.options]; [o[i], o[i + d]] = [o[i + d], o[i]]; set({ options: o }); };
  return (
    <div className="q-card">
      <div className="spread">
        <b>Câu {n}</b>
        <div className="row-sm">
          <select className="input input-sm" aria-label={`Loại câu ${n}`} value={q.kind} onChange={(e) => { const b = blank(e.target.value); onChange({ ...b, id: q.id, text: q.text, explanation: q.explanation, points: q.points, tags: q.tags, difficulty: q.difficulty, ...(['SINGLE', 'MULTIPLE'].includes(q.kind) && ['SINGLE', 'MULTIPLE'].includes(e.target.value) ? { options: q.options, correct: q.correct.slice(0, e.target.value === 'SINGLE' ? 1 : 10) } : {}) }); }}>
            {Object.entries(KIND_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <label className="row-sm small">Điểm <input className="input input-sm num" style={{ width: 64 }} type="number" min={0.5} max={100} step={0.5} value={q.points} onChange={(e) => set({ points: Number(e.target.value) })} aria-label={`Điểm câu ${n}`} /></label>
          {onRemove && <button className="icon-btn" title="Xóa câu" aria-label={`Xóa câu ${n}`} onClick={onRemove}><Trash2 size={16} /></button>}
        </div>
      </div>
      <textarea className="input textarea" rows={2} style={{ marginTop: 10 }} aria-label={`Nội dung câu ${n}`} placeholder={q.kind === 'FILL_BLANK' ? 'Ví dụ: Lệnh ___ tạo kho Git mới' : 'Nội dung câu hỏi'} value={q.text} onChange={(e) => set({ text: e.target.value })} />
      <FormulaPreview text={q.text} label="câu hỏi" />
      {!q.text.includes('$') && <div className="hint" style={{ marginTop: 4 }}>Công thức toán: gõ LaTeX giữa hai dấu $, ví dụ $x^2 + 1$. Áp dụng cho nội dung, đáp án và giải thích.</div>}

      {(q.kind === 'SINGLE' || q.kind === 'MULTIPLE') && <>
        <div className="hint" style={{ marginTop: 6 }}>Đánh dấu {q.kind === 'SINGLE' ? 'một đáp án đúng' : 'mọi đáp án đúng'} ở ô bên trái.</div>
        {q.options.map((o, i) => (
          <div className="opt" key={o.id}>
            <input type={q.kind === 'SINGLE' ? 'radio' : 'checkbox'} name={`q${n}`} checked={q.correct.includes(o.id)} onChange={() => toggle(o.id)} aria-label={`Lựa chọn ${i + 1} là đáp án đúng`} />
            <input className="input grow" value={o.text} placeholder={`Lựa chọn ${i + 1}`} aria-label={`Lựa chọn ${i + 1}`} onChange={(e) => setOpt(o.id, e.target.value)} />
            <button className="icon-btn" title="Bỏ lựa chọn" aria-label={`Bỏ lựa chọn ${i + 1}`} onClick={() => delOpt(o.id)}><Trash2 size={15} /></button>
          </div>
        ))}
        <button className="btn btn-text btn-sm" style={{ marginTop: 8 }} onClick={() => set({ options: [...q.options, { id: oid(), text: '' }] })}><Plus size={14} />Thêm lựa chọn</button>
      </>}

      {q.kind === 'TRUE_FALSE' && (
        <div className="row" style={{ marginTop: 10 }} role="radiogroup" aria-label="Đáp án đúng">
          <label className="check"><input type="radio" name={`q${n}`} checked={q.correct[0] === 'true'} onChange={() => set({ correct: ['true'] })} /> Đúng</label>
          <label className="check"><input type="radio" name={`q${n}`} checked={q.correct[0] === 'false'} onChange={() => set({ correct: ['false'] })} /> Sai</label>
        </div>
      )}

      {q.kind === 'FILL_BLANK' && <>
        <div className="hint" style={{ marginTop: 6 }}>Các đáp án được chấp nhận. Không phân biệt chữ hoa, khoảng trắng thừa.</div>
        {q.correct.map((c, i) => (
          <div className="opt" key={i}>
            <input className="input grow" value={c} placeholder={`Đáp án chấp nhận ${i + 1}`} aria-label={`Đáp án chấp nhận ${i + 1}`} onChange={(e) => set({ correct: q.correct.map((x, k) => (k === i ? e.target.value : x)) })} />
            <button className="icon-btn" aria-label={`Bỏ đáp án ${i + 1}`} title="Bỏ đáp án" onClick={() => set({ correct: q.correct.filter((_, k) => k !== i) })}><Trash2 size={15} /></button>
          </div>
        ))}
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn btn-text btn-sm" onClick={() => set({ correct: [...q.correct, ''] })}><Plus size={14} />Thêm đáp án chấp nhận</button>
          <label className="check small"><input type="checkbox" checked={!!q.data.ignoreAccents} onChange={(e) => set({ data: { ...q.data, ignoreAccents: e.target.checked } })} /> Chấp nhận cả khi gõ không dấu</label>
        </div>
      </>}

      {q.kind === 'MATCHING' && <>
        <div className="hint" style={{ marginTop: 6 }}>Mỗi dòng là một cặp đúng. Học viên thấy cột phải đã xáo trộn và chọn vế ghép cho từng dòng.</div>
        {q.data.lefts.map((l: Opt, i: number) => (
          <div className="opt" key={l.id}>
            <input className="input grow" value={l.text} placeholder={`Vế trái ${i + 1}`} aria-label={`Vế trái ${i + 1}`} onChange={(e) => set({ data: { lefts: q.data.lefts.map((x: Opt) => (x.id === l.id ? { ...x, text: e.target.value } : x)) } })} />
            <span className="muted">↔</span>
            <input className="input grow" value={q.options.find((o) => o.id === l.id)?.text ?? ''} placeholder={`Vế phải ${i + 1}`} aria-label={`Vế phải ${i + 1}`} onChange={(e) => setOpt(l.id, e.target.value)} />
            <button className="icon-btn" title="Bỏ cặp" aria-label={`Bỏ cặp ${i + 1}`} onClick={() => set({ options: q.options.filter((o) => o.id !== l.id), data: { lefts: q.data.lefts.filter((x: Opt) => x.id !== l.id) } })}><Trash2 size={15} /></button>
          </div>
        ))}
        <button className="btn btn-text btn-sm" style={{ marginTop: 8 }} onClick={() => { const id = oid(); set({ options: [...q.options, { id, text: '' }], data: { lefts: [...q.data.lefts, { id, text: '' }] } }); }}><Plus size={14} />Thêm cặp</button>
      </>}

      {q.kind === 'ORDERING' && <>
        <div className="hint" style={{ marginTop: 6 }}>Nhập các mục theo đúng thứ tự. Học viên nhận danh sách đã xáo trộn.</div>
        {q.options.map((o, i) => (
          <div className="opt" key={o.id}>
            <span className="num muted" style={{ width: 20 }}>{i + 1}.</span>
            <input className="input grow" value={o.text} placeholder={`Mục ${i + 1}`} aria-label={`Mục ${i + 1}`} onChange={(e) => setOpt(o.id, e.target.value)} />
            <button className="icon-btn" aria-label={`Đưa mục ${i + 1} lên`} disabled={i === 0} onClick={() => moveOpt(i, -1)}><ArrowUp size={14} /></button>
            <button className="icon-btn" aria-label={`Đưa mục ${i + 1} xuống`} disabled={i === q.options.length - 1} onClick={() => moveOpt(i, 1)}><ArrowDown size={14} /></button>
            <button className="icon-btn" aria-label={`Bỏ mục ${i + 1}`} onClick={() => delOpt(o.id)}><Trash2 size={15} /></button>
          </div>
        ))}
        <button className="btn btn-text btn-sm" style={{ marginTop: 8 }} onClick={() => set({ options: [...q.options, { id: oid(), text: '' }] })}><Plus size={14} />Thêm mục</button>
      </>}

      {q.kind === 'SHORT_ANSWER' && (
        <textarea className="input textarea" rows={2} style={{ marginTop: 8 }} aria-label="Bài mẫu" placeholder="Bài mẫu hoặc ý chính để chấm (học viên thấy sau khi chấm xong)" value={q.data.sampleAnswer ?? ''} onChange={(e) => set({ data: { ...q.data, sampleAnswer: e.target.value } })} />
      )}

      <input className="input input-sm" style={{ marginTop: 8 }} aria-label={`Giải thích câu ${n}`} placeholder="Giải thích hiện sau khi nộp bài (không bắt buộc)" value={q.explanation} onChange={(e) => set({ explanation: e.target.value })} />
      <FormulaPreview text={q.explanation} label="giải thích" />
      {showMeta && (
        <div className="row" style={{ marginTop: 8 }}>
          <input className="input input-sm grow" aria-label={`Nhãn câu ${n}`} placeholder="Nhãn, cách nhau bởi dấu phẩy (dùng để rút đề)" value={q.tags.join(', ')} onChange={(e) => set({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} />
          <select className="input input-sm" aria-label={`Độ khó câu ${n}`} value={q.difficulty} onChange={(e) => set({ difficulty: Number(e.target.value) })}>
            <option value={1}>Dễ</option><option value={2}>Vừa</option><option value={3}>Khó</option>
          </select>
        </div>
      )}
    </div>
  );
}
