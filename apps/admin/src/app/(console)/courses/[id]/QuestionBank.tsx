'use client';
import { useCallback, useEffect, useState } from 'react';
import { Download, Plus, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { blank, DIFF, fromServer, KIND_NAMES, type Q, QuestionFields, toServer } from './Question';

/** Ngân hàng câu hỏi của khóa: soạn, lọc theo nhãn, nhập/xuất Excel và QTI, xem thống kê độ khó thực tế. */
export function QuestionBank({ courseId, toast }: { courseId: string; toast: any }) {
  const [data, setData] = useState<{ questions: any[]; tags: string[] } | null>(null);
  const [stats, setStats] = useState<any[]>([]);
  const [tag, setTag] = useState('');
  const [edit, setEdit] = useState<Q | null>(null);
  const [busy, setBusy] = useState(false);
  const [importTag, setImportTag] = useState('');
  const load = useCallback(async () => {
    const [b, s] = await Promise.all([api(`/admin/courses/${courseId}/bank`), api(`/admin/courses/${courseId}/question-stats`)]);
    setData(b); setStats(s);
  }, [courseId]);
  useEffect(() => { load().catch((e) => toast.show(e.message)); }, [load, toast.show]);
  const run = async (fn: () => Promise<any>, done: string) => {
    setBusy(true);
    try { await fn(); toast.show(done); await load(); return true; } catch (e: any) { toast.show(e.message); return false; } finally { setBusy(false); }
  };
  const save = async () => {
    if (!edit) return;
    const body = toServer(edit);
    const ok = await run(() => (edit.id ? api(`/admin/bank/${edit.id}`, { method: 'PUT', body }) : api(`/admin/courses/${courseId}/bank`, { method: 'POST', body })), edit.id ? 'Đã sửa câu hỏi' : 'Đã thêm câu hỏi vào ngân hàng');
    if (ok) setEdit(null);
  };
  const onImport = async (file: File | undefined) => {
    if (!file) return;
    const fd = new FormData(); fd.append('file', file); if (importTag.trim()) fd.append('tag', importTag.trim());
    setBusy(true);
    try {
      const r: any = await api(`/admin/courses/${courseId}/bank/import`, { form: fd });
      toast.show(`Đã nhập ${r.created} câu${r.skipped.length ? `, bỏ qua ${r.skipped.length} dòng có lỗi` : ''}`);
      if (r.skipped.length) window.alert(`Các dòng bị bỏ qua:\n${r.skipped.slice(0, 20).map((s: any) => `${s.name}: ${s.reason}`).join('\n')}`);
      await load();
    } catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  const list = (data?.questions ?? []).filter((q) => !tag || q.tags.includes(tag));
  const stat = (id: string) => stats.find((s) => s.questionId === id);
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <h3>Ngân hàng câu hỏi ({data?.questions.length ?? 0})</h3>
          <div className="row-sm">
            <a className="btn btn-ghost btn-sm" href={`/api/admin/courses/${courseId}/bank/export?format=xlsx`}><Download size={14} />Xuất Excel</a>
            <a className="btn btn-ghost btn-sm" href={`/api/admin/courses/${courseId}/bank/export?format=qti`}><Download size={14} />Xuất QTI 3.0</a>
            <button className="btn btn-sm" disabled={busy} onClick={() => setEdit({ ...blank(), tags: tag ? [tag] : [] })}><Plus size={14} />Thêm câu</button>
          </div>
        </div>
        <div className="card-body stack">
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <label className="row-sm small">Lọc theo nhãn
              <select className="input input-sm" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">Tất cả</option>{data?.tags.map((t) => <option key={t}>{t}</option>)}</select></label>
            <span className="grow" />
            <input className="input input-sm" style={{ width: 160 }} aria-label="Nhãn gắn cho câu nhập" placeholder="Nhãn gắn cho câu nhập" value={importTag} onChange={(e) => setImportTag(e.target.value)} />
            <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}><Upload size={14} />Nhập Excel hoặc QTI
              <input type="file" hidden accept=".xlsx,.zip,.xml" disabled={busy} onChange={(e) => { onImport(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <a className="small" href="/api/admin/bank-template.xlsx">Tải tệp Excel mẫu</a>
          </div>
          <p className="small muted">Nhận tệp Excel theo mẫu, gói QTI 3.0 hoặc QTI 2.1 (.zip hay .xml) xuất từ Moodle, Canvas và các hệ thống khác.</p>
          {edit && (
            <div className="stack" style={{ border: '2px solid var(--brand)', borderRadius: 'var(--r)', padding: 12 }}>
              <QuestionFields q={edit} n={edit.id ? 'đang sửa' : 'mới'} onChange={setEdit} />
              <div className="row"><button className="btn" disabled={busy} onClick={save}>Lưu vào ngân hàng</button><button className="btn btn-ghost" onClick={() => setEdit(null)}>Hủy</button></div>
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Câu hỏi</th><th>Loại</th><th>Nhãn</th><th>Độ khó</th><th className="right">Điểm</th><th className="right">Tỉ lệ làm đúng</th><th /></tr></thead>
            <tbody>
              {list.map((q) => {
                const s = stat(q.id);
                return (
                  <tr key={q.id}>
                    <td style={{ maxWidth: 380 }}>{q.text}</td>
                    <td className="small">{KIND_NAMES[q.kind]}</td>
                    <td>{q.tags.map((t: string) => <span key={t} className="tag" style={{ marginRight: 4 }}>{t}</span>)}</td>
                    <td className="small">{DIFF[q.difficulty]}</td>
                    <td className="right num">{q.points}</td>
                    <td className="right num">{s ? <span title={`${s.seen} lượt gặp`} className={s.correctRate < 30 ? 'text-danger' : ''}>{s.correctRate}%</span> : <span className="muted">Chưa có</span>}</td>
                    <td className="right" style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn btn-text btn-sm" onClick={() => setEdit(fromServer(q))}>Sửa</button>
                      <button className="btn btn-text btn-sm" disabled={busy} onClick={() => window.confirm('Bỏ câu này khỏi ngân hàng? Các đề đã xuất bản vẫn giữ câu cho tới lần xuất bản sau.') && run(() => api(`/admin/bank/${q.id}`, { method: 'DELETE' }), 'Đã bỏ câu khỏi ngân hàng')}>Bỏ</button>
                    </td>
                  </tr>
                );
              })}
              {!list.length && <tr><td colSpan={7} className="muted">Chưa có câu hỏi. Thêm câu, hoặc nhập từ tệp Excel mẫu.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {!!stats.length && (
        <div className="card card-pad">
          <h3 style={{ marginBottom: 8 }}>Câu khó nhất theo kết quả thực tế</h3>
          <p className="small muted" style={{ marginBottom: 8 }}>Tính trên mọi lượt đã chấm, cả câu cố định trong đề. Câu dưới 30% làm đúng nên xem lại nội dung hoặc đáp án.</p>
          <ol className="small" style={{ paddingLeft: 18 }}>
            {stats.slice(0, 5).map((s) => <li key={s.questionId}>{s.text}: <b>{s.correctRate}%</b> làm đúng hoàn toàn, điểm trung bình {s.avgPercent}% ({s.seen} lượt)</li>)}
          </ol>
        </div>
      )}
    </div>
  );
}
