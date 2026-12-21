'use client';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { oid } from './Question';

const EXT_GROUPS: [string, string[]][] = [
  ['Văn bản', ['pdf', 'doc', 'docx', 'odt', 'txt', 'md']],
  ['Bảng tính, trình chiếu', ['xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp']],
  ['Ảnh', ['png', 'jpg', 'jpeg', 'gif', 'webp']],
  ['Âm thanh, video', ['mp3', 'mp4']],
  ['Mã nguồn, nén', ['zip', 'sql', 'py', 'js', 'ts', 'java', 'c', 'cpp']],
];

/** Cấu hình bài tập: tệp nhận, bài viết, số lần nộp và tiêu chí chấm (rubric). */
export function AssignmentEditor({ lesson, call, busy }: any) {
  const a = lesson.assignment ?? { maxFiles: 3, maxSizeMb: 20, allowedExt: ['pdf', 'docx', 'png', 'jpg'], allowText: true, rubric: [], passPercent: 50, maxSubmissions: 3 };
  const [f, setF] = useState({ maxFiles: String(a.maxFiles), maxSizeMb: String(a.maxSizeMb), allowText: a.allowText, passPercent: String(a.passPercent), maxSubmissions: String(a.maxSubmissions) });
  const [ext, setExt] = useState<string[]>(a.allowedExt);
  const [rub, setRub] = useState<any[]>((a.rubric as any[]).map((r) => ({ ...r, maxPoints: String(r.maxPoints) })));
  const total = rub.reduce((s, r) => s + Number(r.maxPoints || 0), 0);
  const save = () => call(`/admin/lessons/${lesson.id}/assignment`, 'PUT', {
    maxFiles: Number(f.maxFiles), maxSizeMb: Number(f.maxSizeMb), allowedExt: Number(f.maxFiles) ? ext : [], allowText: f.allowText,
    passPercent: Number(f.passPercent), maxSubmissions: Number(f.maxSubmissions),
    rubric: rub.filter((r) => r.title.trim()).map((r) => ({ id: r.id, title: r.title.trim(), description: r.description ?? '', maxPoints: Number(r.maxPoints) })),
  }, 'Đã lưu cấu hình bài tập');
  const n = (k: keyof typeof f, label: string, max: number) => (
    <div className="field" style={{ margin: 0 }}><label className="label" htmlFor={`as-${k}`}>{label}</label><input id={`as-${k}`} className="input input-sm num" style={{ width: 100 }} type="number" min={0} max={max} value={f[k] as string} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>
  );
  return (
    <div className="card">
      <div className="card-head"><h3>Cách nộp và chấm bài tập</h3><button className="btn" disabled={busy} onClick={save}>Lưu bài tập</button></div>
      <div className="card-body stack">
        <p className="small muted">Đề bài ghi ở ô nội dung phía trên. Học viên nộp tệp hoặc viết trực tiếp; bạn chấm theo từng tiêu chí ở trang Chấm bài.</p>
        <div className="row" style={{ flexWrap: 'wrap' }}>{n('maxFiles', 'Số tệp tối đa', 10)}{n('maxSizeMb', 'Mỗi tệp tối đa (MB)', 100)}{n('maxSubmissions', 'Số lần nộp', 20)}{n('passPercent', 'Điểm đạt (%)', 100)}</div>
        <label className="check"><input type="checkbox" checked={f.allowText} onChange={(e) => setF({ ...f, allowText: e.target.checked })} /> Cho viết bài trực tiếp trên trang</label>
        {Number(f.maxFiles) > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label">Định dạng tệp nhận</legend>
            {EXT_GROUPS.map(([g, list]) => (
              <div key={g} className="row-sm" style={{ flexWrap: 'wrap', marginTop: 4 }}>
                <span className="small muted" style={{ width: 150 }}>{g}</span>
                {list.map((e) => <label key={e} className="check small"><input type="checkbox" checked={ext.includes(e)} onChange={(ev) => setExt(ev.target.checked ? [...ext, e] : ext.filter((x) => x !== e))} /> .{e}</label>)}
              </div>
            ))}
          </fieldset>
        )}
        <div>
          <div className="label">Tiêu chí chấm (tổng {total} điểm)</div>
          {rub.map((r, i) => (
            <div className="opt" key={r.id}>
              <input className="input grow" aria-label={`Tên tiêu chí ${i + 1}`} placeholder="Tên tiêu chí, ví dụ: Đúng yêu cầu" value={r.title} onChange={(e) => setRub(rub.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} />
              <input className="input grow" aria-label={`Mô tả tiêu chí ${i + 1}`} placeholder="Mô tả mức đạt (không bắt buộc)" value={r.description ?? ''} onChange={(e) => setRub(rub.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)))} />
              <input className="input num" style={{ width: 80 }} type="number" min={1} max={100} aria-label={`Điểm tối đa tiêu chí ${i + 1}`} value={r.maxPoints} onChange={(e) => setRub(rub.map((x, k) => (k === i ? { ...x, maxPoints: e.target.value } : x)))} />
              <button className="icon-btn" aria-label={`Bỏ tiêu chí ${i + 1}`} title="Bỏ tiêu chí" onClick={() => setRub(rub.filter((_, k) => k !== i))}><Trash2 size={15} /></button>
            </div>
          ))}
          <button className="btn btn-text btn-sm" style={{ marginTop: 8 }} onClick={() => setRub([...rub, { id: oid(), title: '', description: '', maxPoints: '5' }])}><Plus size={14} />Thêm tiêu chí</button>
        </div>
      </div>
    </div>
  );
}
