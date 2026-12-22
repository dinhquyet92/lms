'use client';
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, ExternalLink, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';

export const ACCESS: Record<string, [string, string]> = {
  OPEN: ['Mở công khai', 'tag-ok'],
  RESTRICTED: ['Cần đăng nhập thư viện', 'tag-warn'],
  METADATA_ONLY: ['Chỉ có thông tin, không có tệp', ''],
  UNKNOWN: ['Chưa rõ quyền tải (OAI-PMH)', ''],
  MISSING: ['Không còn trên thư viện', 'tag-bad'],
};
export const meta = (r: any) => [(r.authors ?? []).slice(0, 3).join(', '), r.year, r.itemType, r.publisher].filter(Boolean).join(' · ');
const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Kết quả tìm trên thư viện; bấm Chọn để xem tệp, quyền tải và gắn vào bài. */
export function LibrarySearch({ onPick, pickLabel = 'Gắn vào bài', busy }: { onPick?: (itemId: string, note: string, required: boolean) => Promise<boolean>; pickLabel?: string; busy?: boolean }) {
  const [q, setQ] = useState('');
  const [files, setFiles] = useState(false);
  const [page, setPage] = useState(0);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [note, setNote] = useState('');
  const [required, setRequired] = useState(false);
  const run = async (p = 0) => {
    setLoading(true); setErr(null); setOpen(null);
    try { setRes(await api(`/admin/library/search?q=${encodeURIComponent(q)}&page=${p}${files ? '&files=1' : ''}`)); setPage(p); }
    catch (e: any) { setErr(e.message); setRes(null); }
    finally { setLoading(false); }
  };
  const choose = async (id: string) => {
    if (open === id) { setOpen(null); return; }
    setOpen(id); setDetail(null); setNote(''); setRequired(false);
    try { setDetail(await api(`/admin/library/item?id=${encodeURIComponent(id)}`)); } catch (e: any) { setDetail({ error: e.message }); }
  };
  const pages = res ? Math.ceil(res.total / res.size) : 0;
  return (
    <div className="stack">
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run(0); }}>
        <input className="input grow" placeholder="Nhan đề, tác giả, chủ đề (gõ không dấu cũng được)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm trên thư viện số" maxLength={200} />
        <button className="btn btn-secondary" disabled={loading}><Search size={16} />{loading ? 'Đang tìm' : 'Tìm'}</button>
      </form>
      <label className="check small"><input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} /> Chỉ tài liệu có tệp số hóa</label>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      {res && (
        <div className="stack" style={{ gap: 0 }}>
          <div className="small muted" style={{ marginBottom: 6 }}>{res.total ? `${res.total} tài liệu` : 'Không tìm thấy tài liệu nào. Thử từ khóa ngắn hơn.'}</div>
          <ul className="res-list lib-results">
            {res.items.map((r: any) => (
              <li key={r.itemId} className="lib-row">
                <BookOpen size={17} aria-hidden="true" />
                <div className="grow lib-col">
                  <span className="strong">{r.title}</span>
                  <span className="tiny muted">{meta(r)}{r.handle ? ` · handle ${r.handle}` : ''}</span>
                  {r.abstract && <span className="tiny muted clamp2">{r.abstract}</span>}
                  {open === r.itemId && (
                    <div className="lib-pick">
                      {!detail ? <span className="small muted">Đang đọc từ thư viện...</span> : detail.error ? <div className="notice notice-bad">{detail.error}</div> : (
                        <div className="stack" style={{ gap: 8 }}>
                          <div className="row-sm" style={{ flexWrap: 'wrap' }}>
                            <span className={`tag ${ACCESS[detail.access]?.[1] ?? ''}`}>{ACCESS[detail.access]?.[0] ?? detail.access}</span>
                            {detail.files.map((f: any) => <span key={f.id} className="tiny muted">{f.name}, {size(f.sizeBytes)}{f.open ? '' : ' (hạn chế)'}</span>)}
                            {detail.itemUrl && <a className="small" href={detail.itemUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Xem trên thư viện</a>}
                          </div>
                          {onPick && <>
                            <textarea className="input" rows={2} maxLength={500} placeholder="Ghi chú cho học viên (không bắt buộc), ví dụ: đọc chương 3, trang 45 đến 60" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Ghi chú cho học viên" />
                            <label className="check small"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Bắt buộc đọc</label>
                            <div><button className="btn btn-sm" disabled={busy} onClick={async () => { if (await onPick(r.itemId, note, required)) setOpen(null); }}>{pickLabel}</button></div>
                          </>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <button className="btn btn-ghost btn-sm" aria-expanded={open === r.itemId} onClick={() => choose(r.itemId)}>{open === r.itemId ? 'Đóng' : 'Chọn'}</button>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="row-sm" style={{ marginTop: 8 }}>
              <button className="btn btn-ghost btn-sm" disabled={page === 0 || loading} onClick={() => run(page - 1)}>Trang trước</button>
              <span className="small muted">Trang {page + 1}/{pages}</span>
              <button className="btn btn-ghost btn-sm" disabled={page + 1 >= pages || loading} onClick={() => run(page + 1)}>Trang sau</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Tài liệu thư viện số (DSpace) của bài: tìm trên thư viện, gắn kèm ghi chú, sắp xếp, gỡ. */
export function LessonLibrary({ lesson, courseId, call, busy, toast }: any) {
  const [status, setStatus] = useState<any>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  useEffect(() => { api('/admin/library/status').then(setStatus).catch(() => setStatus({ enabled: false })); }, []);
  const items: any[] = lesson.libraryRefs ?? [];
  if (status && !status.enabled && !items.length) return null;
  return (
    <div className="card">
      <div className="card-head"><h3>Tài liệu thư viện số</h3><span className="small muted">{items.length} tài liệu{status?.name ? ` · ${status.name}` : ''}</span></div>
      <div className="card-body stack">
        {status && status.enabled && !status.ok && <div className="notice notice-warn" role="status">Chưa kết nối được thư viện số: {status.error}. Tài liệu đã gắn vẫn hiện cho học viên.</div>}
        {items.length > 0 && (
          <ul className="res-list">
            {items.map((r, i) => {
              const a = r.missing ? 'MISSING' : r.access;
              return (
                <li key={r.id} className="lib-row">
                  <BookOpen size={17} aria-hidden="true" />
                  <div className="grow lib-col">
                    <span className="strong">{r.title}</span>
                    <span className="tiny muted">{meta(r)}</span>
                    <span className="row-sm" style={{ flexWrap: 'wrap' }}>
                      <span className={`tag ${ACCESS[a]?.[1] ?? ''}`}>{ACCESS[a]?.[0] ?? a}</span>
                      {r.required && <span className="tag tag-brand">Bắt buộc đọc</span>}
                    </span>
                    {edit === r.id ? (
                      <div className="stack" style={{ gap: 6, marginTop: 4 }}>
                        <textarea className="input" rows={2} maxLength={500} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} aria-label="Ghi chú cho học viên" />
                        <div className="row-sm">
                          <button className="btn btn-sm" disabled={busy} onClick={async () => { if (await call(`/admin/library-refs/${r.id}`, 'PATCH', { note: noteDraft }, 'Đã lưu ghi chú')) setEdit(null); }}>Lưu ghi chú</button>
                          <button className="btn btn-ghost btn-sm" onClick={() => setEdit(null)}>Hủy</button>
                        </div>
                      </div>
                    ) : r.note ? <span className="small">Ghi chú: {r.note}</span> : null}
                    <span className="row-sm" style={{ gap: 12 }}>
                      {edit !== r.id && <button className="link-btn small" onClick={() => { setEdit(r.id); setNoteDraft(r.note ?? ''); }}>{r.note ? 'Sửa ghi chú' : 'Thêm ghi chú'}</button>}
                      <button className="link-btn small" disabled={busy} onClick={() => call(`/admin/library-refs/${r.id}`, 'PATCH', { required: !r.required }, r.required ? 'Đã bỏ bắt buộc đọc' : 'Đã đặt bắt buộc đọc')}>{r.required ? 'Bỏ bắt buộc đọc' : 'Đặt bắt buộc đọc'}</button>
                    </span>
                  </div>
                  <button className="icon-btn" title="Lên" aria-label={`Đưa ${r.title} lên`} disabled={busy || i === 0} onClick={() => call(`/admin/library-refs/${r.id}/move`, 'POST', { dir: 'up' }, 'Đã đổi thứ tự')}><ArrowUp size={15} /></button>
                  <button className="icon-btn" title="Xuống" aria-label={`Đưa ${r.title} xuống`} disabled={busy || i === items.length - 1} onClick={() => call(`/admin/library-refs/${r.id}/move`, 'POST', { dir: 'down' }, 'Đã đổi thứ tự')}><ArrowDown size={15} /></button>
                  <button className="icon-btn" title="Gỡ khỏi bài" aria-label={`Gỡ ${r.title}`} disabled={busy} onClick={() => window.confirm(`Gỡ "${r.title}" khỏi bài? Học viên đang học phiên bản cũ vẫn thấy cho đến khi xuất bản lại.`) && call(`/admin/library-refs/${r.id}`, 'DELETE', undefined, 'Đã gỡ tài liệu')}><Trash2 size={15} /></button>
                </li>
              );
            })}
          </ul>
        )}
        {status?.enabled && (
          <details open={!items.length}>
            <summary className="label" style={{ cursor: 'pointer' }}>Tìm và gắn tài liệu từ thư viện</summary>
            <div style={{ marginTop: 10 }}>
              <LibrarySearch busy={busy} onPick={async (itemId, note, required) => !!(await call(`/admin/lessons/${lesson.id}/library`, 'POST', { itemId, note, required }, 'Đã gắn tài liệu vào bản nháp'))} />
            </div>
          </details>
        )}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="hint" style={{ margin: 0 }}>Học viên thấy sau khi xuất bản. Tệp không chép sang LMS: học viên mở trên thư viện, theo quyền thư viện đặt.</span>
          {items.length > 0 && status?.enabled && (
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={async () => {
              try { const r: any = await api(`/admin/courses/${courseId}/library/refresh`, { method: 'POST', body: {} }); toast.show(`Đã đọc lại ${r.total} tài liệu: ${r.ok} cập nhật${r.missing ? `, ${r.missing} không còn trên thư viện` : ''}${r.error ? `, ${r.error} lỗi kết nối` : ''}`); location.reload(); }
              catch (e: any) { toast.show(e.message); }
            }}><RefreshCw size={14} />Cập nhật từ thư viện</button>
          )}
        </div>
      </div>
    </div>
  );
}
