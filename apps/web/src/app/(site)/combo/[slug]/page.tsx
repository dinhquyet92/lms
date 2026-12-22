import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PackageOpen } from 'lucide-react';
import { CourseCard, type CourseSummary } from '@/components/CourseCard';
import { BundleBuy } from '@/components/BundleBuy';
import type { BundleSummary } from '@/components/BundleCard';
import { vnd } from '@lms/ui/format';
import { publicApi, trySafe } from '@/lib/server';

// Dựng sẵn (ISR) như trang khóa học: làm mới sau 5 phút hoặc khi API báo combo đổi
export const revalidate = 300;
export async function generateStaticParams() { return []; }

const load = (slug: string) => trySafe(publicApi<BundleSummary & { courses: any[] }>(`/bundles/${encodeURIComponent(slug)}`, { tags: [`bundle:${slug}`, 'catalog'] }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const b = await load((await params).slug);
  return b ? { title: b.title, description: b.summary } : { title: 'Không tìm thấy combo', robots: { index: false } };
}

export default async function ComboPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [b, all] = await Promise.all([load(slug), publicApi<CourseSummary[]>('/courses', { tags: ['catalog'] }).catch(() => [] as CourseSummary[])]);
  if (!b) notFound();
  const cards = b.courses.map((c) => all.find((x) => x.slug === c.slug)).filter(Boolean) as CourseSummary[];
  const save = b.listTotalVnd - b.priceVnd;
  return (
    <div className="container" style={{ padding: '32px 24px 64px' }}>
      <div className="crumbs"><Link href="/search">Khóa học</Link> › Combo</div>
      <div className="combo-head">
        <div>
          <span className="tag tag-brand"><PackageOpen size={14} /> Combo {b.courses.length} khóa</span>
          <h1 style={{ fontSize: 32, marginTop: 10 }}>{b.title}</h1>
          <p className="lead" style={{ marginTop: 8 }}>{b.summary}</p>
        </div>
        <aside className="card card-pad">
          <div className="price">{vnd(b.priceVnd)}</div>
          {save > 0 && <p className="small" style={{ marginTop: 4 }}><s className="muted">{vnd(b.listTotalVnd)}</s> <span style={{ color: 'var(--ok)' }}>tiết kiệm {vnd(save)}</span></p>}
          <div style={{ marginTop: 14 }}><BundleBuy slug={b.slug} courseSlugs={b.courses.map((c) => c.slug)} /></div>
          <p className="small muted" style={{ marginTop: 10 }}>Một đơn, một lần thanh toán: các khóa mở cùng lúc, học không giới hạn thời gian.</p>
        </aside>
      </div>
      <h2 style={{ fontSize: 22, margin: '32px 0 16px' }}>Các khóa trong combo</h2>
      <div className="course-grid">{cards.map((c) => <CourseCard key={c.slug} c={c} />)}</div>
    </div>
  );
}
