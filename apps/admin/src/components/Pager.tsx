import Link from 'next/link';

/** Thanh phân trang cho danh sách quản trị. `base` là đường dẫn trang, `sp` là tham số đang có (lọc, tìm). */
export function Pager({ base, sp, total, pageSize = 50 }: { base: string; sp: Record<string, string | undefined>; total: number; pageSize?: number }) {
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => {
    const q = new URLSearchParams(Object.entries({ ...sp, page: p > 1 ? String(p) : '' }).filter(([, v]) => v) as [string, string][]);
    return `${base}${q.toString() ? `?${q}` : ''}`;
  };
  const from = total ? (page - 1) * pageSize + 1 : 0, to = Math.min(total, page * pageSize);
  return (
    <div className="pager">
      <span className="small muted">{from}–{to} trong {total.toLocaleString('vi-VN')} dòng</span>
      <span className="row-sm">
        {page > 1 ? <Link className="btn btn-secondary btn-sm" href={href(page - 1)}>Trang trước</Link> : <span className="btn btn-secondary btn-sm" aria-disabled="true" style={{ opacity: .5 }}>Trang trước</span>}
        <span className="small">Trang {page}/{pages}</span>
        {page < pages ? <Link className="btn btn-secondary btn-sm" href={href(page + 1)}>Trang sau</Link> : <span className="btn btn-secondary btn-sm" aria-disabled="true" style={{ opacity: .5 }}>Trang sau</span>}
      </span>
    </div>
  );
}

/** Ô tìm và khoảng ngày (gửi bằng GET, giữ các bộ lọc khác). */
export function ListFilter({ sp, placeholder, keep = [] }: { sp: Record<string, string | undefined>; placeholder: string; keep?: string[] }) {
  return (
    <form className="list-filter" method="get">
      {keep.map((k) => (sp[k] ? <input key={k} type="hidden" name={k} value={sp[k]} /> : null))}
      <input className="input input-sm" name="q" defaultValue={sp.q ?? ''} placeholder={placeholder} aria-label="Tìm" />
      <label className="small muted">Từ <input className="input input-sm" type="date" name="from" defaultValue={sp.from ?? ''} /></label>
      <label className="small muted">đến <input className="input input-sm" type="date" name="to" defaultValue={sp.to ?? ''} /></label>
      <button className="btn btn-secondary btn-sm" type="submit">Lọc</button>
    </form>
  );
}
