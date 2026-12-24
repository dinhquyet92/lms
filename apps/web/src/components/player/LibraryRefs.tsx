import { BookOpen, ExternalLink, FileText, Lock } from 'lucide-react';

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ext = (f: string) => (f.split('.').pop() ?? '').toUpperCase();

export const ACCESS: Record<string, [string, string]> = {
  OPEN: ['Đọc được ngay', 'tag-ok'],
  RESTRICTED: ['Cần đăng nhập thư viện', 'tag-warn'],
  METADATA_ONLY: ['Chỉ có bản in hoặc thông tin', ''],
  UNKNOWN: ['Xem trên thư viện', ''],
  MISSING: ['Không còn trên thư viện', 'tag-bad'],
};

type Ref = {
  id: string; title: string; authors: string[]; year: string | null; itemType: string | null; publisher: string | null; abstract: string;
  access: string; note: string; required: boolean; itemUrl: string | null; files: { id: string; name: string; sizeBytes: number; open: boolean; url: string | null }[];
};

/** Một tài liệu thư viện: nhan đề, tác giả, năm, ghi chú của giảng viên, nút mở trên thư viện. */
export function LibraryItem({ r, headingLevel = 4 }: { r: Ref; headingLevel?: 3 | 4 }) {
  const [label, tone] = ACCESS[r.access] ?? ACCESS.UNKNOWN;
  const H = `h${headingLevel}` as 'h3' | 'h4';
  const meta = [r.authors.slice(0, 3).join(', ') + (r.authors.length > 3 ? ' và cộng sự' : ''), r.year, r.itemType, r.publisher].filter(Boolean).join(' · ');
  return (
    <li className="lib-item">
      <BookOpen size={20} aria-hidden="true" />
      <div className="grow lib-col">
        <H className="strong" style={{ fontSize: 15, margin: 0 }}>{r.title}</H>
        {meta && <span className="small muted">{meta}</span>}
        <span className="row-sm" style={{ flexWrap: 'wrap', gap: 6 }}>
          <span className={`tag ${tone}`}>{label}</span>
          {r.required && <span className="tag tag-brand">Bắt buộc đọc</span>}
        </span>
        {r.note && <p className="small" style={{ margin: 0 }}><b>Giảng viên dặn:</b> {r.note}</p>}
        {r.abstract && <details className="small"><summary style={{ cursor: 'pointer' }}>Tóm tắt</summary><p className="muted" style={{ margin: '6px 0 0' }}>{r.abstract}</p></details>}
        <div className="row-sm" style={{ flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          {r.files.filter((f) => f.url).map((f) => (
            <a key={f.id} className={`btn btn-sm ${f.open ? '' : 'btn-ghost'}`} href={f.url!} target="_blank" rel="noopener noreferrer" aria-label={`${f.open ? 'Mở tài liệu' : 'Đăng nhập thư viện để mở tài liệu'} ${f.name}`}>
              {f.open ? <FileText size={15} /> : <Lock size={15} />}{f.open ? 'Mở tài liệu' : 'Đăng nhập để mở tài liệu'}<span className="lib-fmeta">({ext(f.name)}{f.sizeBytes ? `, ${size(f.sizeBytes)}` : ''})</span>
            </a>
          ))}
          {r.itemUrl && <a className="btn btn-sm btn-text" href={r.itemUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Xem trên thư viện</a>}
        </div>
      </div>
    </li>
  );
}

/** Tài liệu thư viện số gắn trong bài. */
export function LibraryRefs({ items, readingListHref }: { items: Ref[]; readingListHref?: string }) {
  if (!items?.length) return null;
  return (
    <section aria-labelledby="lib-h" className="res-box">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
        <h3 id="lib-h" style={{ fontSize: 16, margin: 0 }}>Tài liệu thư viện số</h3>
        {readingListHref && <a className="small" href={readingListHref}>Danh mục cả khóa</a>}
      </div>
      <p className="tiny muted" style={{ margin: '0 0 6px' }}>Tài liệu mở trên trang thư viện, trong thẻ mới. Tài liệu hạn chế cần đăng nhập bằng tài khoản thư viện.</p>
      <ul className="res-list lib-list">{items.map((r) => <LibraryItem key={r.id} r={r} />)}</ul>
    </section>
  );
}
