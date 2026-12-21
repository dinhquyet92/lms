'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { FileText, Paperclip, Trash2 } from 'lucide-react';

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.txt,.csv,.zip,.png,.jpg,.jpeg';

/** Tài liệu đính kèm của bài: tải lên kèm tiến độ, xóa khỏi bản nháp. */
export function LessonResources({ lesson, call, busy, toast }: any) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const send = (f: File) => {
    const fd = new FormData();
    fd.append('file', f);
    if (title.trim()) fd.append('title', title.trim());
    const x = new XMLHttpRequest();
    x.open('POST', `/api/admin/lessons/${lesson.id}/resources`);
    x.setRequestHeader('x-lms-csrf', '1');
    x.upload.onprogress = (e) => e.lengthComputable && setPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => {
      setPct(null);
      if (x.status < 300) { setTitle(''); toast.show('Đã đính kèm tài liệu vào bản nháp'); router.refresh(); }
      else { try { toast.show(JSON.parse(x.responseText).message); } catch { toast.show(`Lỗi ${x.status}`); } }
    };
    x.onerror = () => { setPct(null); toast.show('Mất kết nối khi tải lên'); };
    x.send(fd);
  };
  const items: any[] = lesson.resources ?? [];
  return (
    <div className="card">
      <div className="card-head"><h3>Tài liệu đính kèm</h3><span className="small muted">{items.length} tài liệu</span></div>
      <div className="card-body">
        {items.length > 0 && (
          <ul className="res-list" style={{ marginBottom: 14 }}>
            {items.map((r) => (
              <li key={r.id}>
                <FileText size={17} aria-hidden="true" />
                <span className="grow"><span className="strong">{r.title}</span><span className="tiny muted"> · {r.filename}, {size(r.sizeBytes)}</span></span>
                <button className="icon-btn" title="Gỡ tài liệu" aria-label={`Gỡ ${r.title}`} disabled={busy} onClick={() => window.confirm(`Gỡ "${r.title}" khỏi bài? Học viên đang học phiên bản cũ vẫn tải được cho đến khi xuất bản lại.`) && call(`/admin/resources/${r.id}`, 'DELETE', undefined, 'Đã gỡ tài liệu')}><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <input className="input grow" placeholder="Tên hiển thị (để trống thì dùng tên file)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Tên tài liệu" maxLength={200} />
          <input ref={ref} type="file" accept={ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ''; }} />
          <button className="btn btn-secondary" disabled={pct !== null} onClick={() => ref.current?.click()}><Paperclip size={16} />{pct !== null ? `Đang tải ${pct}%` : 'Chọn file'}</button>
        </div>
        <div className="hint">PDF, Word, Excel, PowerPoint, OpenDocument, TXT, CSV, ZIP, PNG, JPG; tối đa 100 MB. Học viên tải về sau khi xuất bản; người học thử không tải được.</div>
      </div>
    </div>
  );
}
