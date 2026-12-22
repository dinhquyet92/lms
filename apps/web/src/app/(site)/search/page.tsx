import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { CourseRow, type CourseSummary } from '@/components/CourseCard';
import { publicApi } from '@/lib/server';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Tìm khóa học' };

type SP = { q?: string; category?: string; level?: string; price?: string; sort?: string };
const SORTS: [string, string][] = [['popular', 'Phổ biến nhất'], ['newest', 'Mới nhất'], ['price_asc', 'Giá thấp đến cao'], ['price_desc', 'Giá cao đến thấp']];

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
  const [results, facets] = await Promise.all([
    publicApi<CourseSummary[]>(`/courses?${qs}`, { revalidate: 60, tags: ['catalog'] }),
    publicApi<{ categories: { name: string; n: number }[]; levels: { name: string; n: number }[] }>('/courses-facets', { revalidate: 60, tags: ['catalog'] }),
  ]);
  const link = (patch: Partial<SP>) => {
    const n = new URLSearchParams(qs);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    return `/search?${n}`;
  };
  return (
    <div className="container">
      <div className="search-layout">
        <aside className="filters">
          <h4>Lĩnh vực</h4>
          <Link href={link({ category: undefined })} className={!sp.category ? 'on' : ''}>Tất cả</Link>
          {facets.categories.map((c) => <Link key={c.name} href={link({ category: c.name })} className={sp.category === c.name ? 'on' : ''}><span>{c.name}</span><span className="muted">{c.n}</span></Link>)}
          <h4>Trình độ</h4>
          <Link href={link({ level: undefined })} className={!sp.level ? 'on' : ''}>Mọi trình độ</Link>
          {facets.levels.map((c) => <Link key={c.name} href={link({ level: c.name })} className={sp.level === c.name ? 'on' : ''}><span>{c.name}</span><span className="muted">{c.n}</span></Link>)}
          <h4>Giá</h4>
          {[[undefined, 'Tất cả'], ['free', 'Miễn phí'], ['paid', 'Trả phí']].map(([v, t]) => <Link key={t} href={link({ price: v })} className={sp.price === v ? 'on' : ''}>{t}</Link>)}
        </aside>
        <section>
          <div className="spread">
            <div>
              <h1 style={{ fontSize: 26 }}>{sp.q ? `Kết quả cho “${sp.q}”` : sp.category ?? 'Tất cả khóa học'}</h1>
              <p className="muted" style={{ marginTop: 4 }}>{results.length} khóa học</p>
            </div>
            {!sp.q && (
              <div className="row-sm">
                <span className="small muted">Sắp xếp</span>
                {SORTS.map(([v, t]) => <Link key={v} href={link({ sort: v })} className={`chip ${(sp.sort ?? 'popular') === v ? 'on' : ''}`}>{t}</Link>)}
              </div>
            )}
          </div>
          {results.length ? results.map((c) => <CourseRow key={c.slug} c={c} />) : (
            <div className="empty"><SearchX size={40} /><h4>Chưa có khóa học khớp</h4><p>Thử từ khóa khác, hoặc <Link href="/search">xem tất cả khóa học</Link>.</p></div>
          )}
        </section>
      </div>
    </div>
  );
}
