'use client';
import { useRef, useState } from 'react';
import { Bold, Code, Heading2, Image as ImageIcon, Italic, Link2, List, ListOrdered, Quote, Sigma, Table } from 'lucide-react';
import { api } from '@/lib/api';

/**
 * Soạn bài đọc bằng Markdown: thanh công cụ chèn cú pháp quanh phần đang chọn, tải ảnh lên kho của hệ thống,
 * xem trước bằng đúng bộ chuyển và bộ lọc mà người học sẽ thấy (gọi API).
 */
export function MarkdownEditor({ id, value, onChange, rows = 14, onError }: { id: string; value: string; onChange: (v: string) => void; rows?: number; onError: (m: string) => void }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [html, setHtml] = useState('');
  const [uploading, setUploading] = useState(false);

  const insert = (before: string, after = '', placeholder = '') => {
    const el = ta.current!;
    const { selectionStart: a, selectionEnd: b } = el;
    const sel = value.slice(a, b) || placeholder;
    const next = value.slice(0, a) + before + sel + after + value.slice(b);
    onChange(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + before.length, a + before.length + sel.length); });
  };
  /** Thêm tiền tố vào đầu các dòng đang chọn; không chọn gì thì áp cho dòng đang đặt con trỏ (dòng trống: chèn chữ mẫu). */
  const linePrefix = (prefix: string, placeholder: string) => {
    const el = ta.current!;
    const a = value.lastIndexOf('\n', el.selectionStart - 1) + 1;
    const endNl = value.indexOf('\n', el.selectionEnd);
    const b = el.selectionEnd > el.selectionStart ? el.selectionEnd : endNl === -1 ? value.length : endNl;
    const sel = value.slice(a, b) || placeholder;
    const lines = sel.split('\n').map((l, i) => (prefix === '1. ' ? `${i + 1}. ` : prefix) + l).join('\n');
    onChange(value.slice(0, a) + lines + value.slice(b));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + lines.length, a + lines.length); });
  };
  const tools: [string, any, () => void][] = [
    ['Đậm', Bold, () => insert('**', '**', 'chữ đậm')],
    ['Nghiêng', Italic, () => insert('*', '*', 'chữ nghiêng')],
    ['Tiêu đề mục', Heading2, () => linePrefix('## ', 'Tiêu đề mục')],
    ['Danh sách', List, () => linePrefix('- ', 'Ý thứ nhất')],
    ['Danh sách đánh số', ListOrdered, () => linePrefix('1. ', 'Bước thứ nhất')],
    ['Trích dẫn', Quote, () => linePrefix('> ', 'Trích dẫn')],
    ['Liên kết', Link2, () => insert('[', '](https://)', 'tên liên kết')],
    ['Khối mã', Code, () => insert('\n```\n', '\n```\n', 'mã nguồn')],
    ['Công thức toán (LaTeX)', Sigma, () => insert('$', '$', 'x^2 + y^2 = z^2')],
    ['Bảng', Table, () => insert('\n| Cột 1 | Cột 2 |\n|---|---|\n| ', ' | |\n', 'nội dung')],
  ];
  const upload = async (f: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api<{ markdown: string }>('/admin/content-images', { form: fd });
      insert(`\n${r.markdown}\n`);
    } catch (e: any) { onError(e.message); } finally { setUploading(false); }
  };
  const showPreview = async () => {
    setMode('preview');
    try { setHtml((await api<{ html: string }>('/admin/markdown/preview', { body: { body: value } })).html); } catch (e: any) { onError(e.message); }
  };

  return (
    <div className="md-editor">
      <div className="md-bar" role="toolbar" aria-label="Định dạng bài đọc">
        <div className="tabs-mini">
          <button type="button" className={mode === 'write' ? 'on' : ''} aria-pressed={mode === 'write'} onClick={() => setMode('write')}>Soạn</button>
          <button type="button" className={mode === 'preview' ? 'on' : ''} aria-pressed={mode === 'preview'} onClick={() => void showPreview()}>Xem trước</button>
        </div>
        {mode === 'write' && (
          <div className="row-sm">
            {tools.map(([t, Icon, fn]) => <button key={t} type="button" className="icon-btn" style={{ width: 30, height: 30 }} title={t} aria-label={t} onClick={fn}><Icon size={15} /></button>)}
            <button type="button" className="icon-btn" style={{ width: 30, height: 30 }} title="Chèn ảnh" aria-label="Chèn ảnh" disabled={uploading} onClick={() => file.current?.click()}><ImageIcon size={15} /></button>
            <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
          </div>
        )}
      </div>
      {mode === 'write'
        ? <textarea ref={ta} id={id} className="input textarea md-input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
        : <div className="prose md-preview" aria-live="polite" dangerouslySetInnerHTML={{ __html: html || '<p class="muted">Chưa có nội dung.</p>' }} />}
    </div>
  );
}
