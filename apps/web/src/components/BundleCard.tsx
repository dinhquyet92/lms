import Link from 'next/link';
import { PackageOpen } from 'lucide-react';
import { CourseArt } from '@lms/ui/art';
import { vnd } from '@lms/ui/format';
import { categoryIcon } from './categoryIcon';

export interface BundleSummary {
  slug: string; title: string; summary: string; priceVnd: number; listTotalVnd: number;
  courses: { slug: string; title: string; instructor: string; coverColor: string; category: string; priceVnd: number }[];
}

export function BundleCard({ b }: { b: BundleSummary }) {
  const save = b.listTotalVnd - b.priceVnd;
  return (
    <Link href={`/combo/${b.slug}`} className="bundle-card">
      <div className="bundle-arts">
        {b.courses.slice(0, 3).map((c) => <div key={c.slug}><CourseArt slug={c.slug} color={c.coverColor} icon={categoryIcon(c.category)} /></div>)}
      </div>
      <div className="bundle-body">
        <span className="tag tag-brand"><PackageOpen size={14} /> Combo {b.courses.length} khóa</span>
        <h3>{b.title}</h3>
        <p className="small muted clamp2">{b.summary}</p>
        <div className="row-sm" style={{ marginTop: 8, alignItems: 'baseline' }}>
          <span className="strong" style={{ fontSize: 18 }}>{vnd(b.priceVnd)}</span>
          {save > 0 && <><s className="small muted">{vnd(b.listTotalVnd)}</s><span className="small" style={{ color: 'var(--ok)' }}>tiết kiệm {vnd(save)}</span></>}
        </div>
      </div>
    </Link>
  );
}
