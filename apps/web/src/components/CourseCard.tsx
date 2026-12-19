import Link from 'next/link';
import { CourseArt } from '@lms/ui/art';
import { categoryIcon } from './categoryIcon';
import { duration, vnd } from '@lms/ui/format';

export interface CourseSummary {
  slug: string; title: string; summary: string; instructor: string; level: string; category: string; coverColor: string;
  accessMode: string; priceVnd: number; lessonCount: number; totalMinutes: number; learners: number;
}

export const Price = ({ c }: { c: Pick<CourseSummary, 'accessMode' | 'priceVnd'> }) =>
  c.accessMode === 'FREE' ? <span style={{ color: 'var(--ok)' }}>Miễn phí</span> : c.accessMode === 'PRIVATE' ? <span className="muted">Theo dự án</span> : <>{vnd(c.priceVnd)}</>;

export function CourseCard({ c }: { c: CourseSummary }) {
  return (
    <Link href={`/courses/${c.slug}`} className="cc">
      <div className="cc-thumb"><CourseArt slug={c.slug} color={c.coverColor} label={c.title} icon={categoryIcon(c.category)} />{c.accessMode === 'FREE' && <span className="free">Miễn phí</span>}</div>
      <div className="cc-body">
        <span className="cc-cat">{c.category}</span>
        <span className="cc-title clamp2">{c.title}</span>
        <span className="cc-meta">{c.instructor}</span>
        <span className="cc-meta">{c.level}<span className="dot" />{duration(c.totalMinutes)}<span className="dot" />{c.lessonCount} bài</span>
        <span className="cc-price"><Price c={c} /></span>
      </div>
    </Link>
  );
}

export function CourseRow({ c }: { c: CourseSummary }) {
  return (
    <Link href={`/courses/${c.slug}`} className="cr">
      <div className="cc-thumb"><CourseArt slug={c.slug} color={c.coverColor} label={c.title} icon={categoryIcon(c.category)} /></div>
      <div className="cc-body" style={{ paddingTop: 0 }}>
        <span className="cc-cat">{c.category}</span>
        <span className="cc-title">{c.title}</span>
        <span className="sub small clamp2">{c.summary}</span>
        <span className="cc-meta">{c.instructor}</span>
        <span className="cc-meta">{c.level}<span className="dot" />{duration(c.totalMinutes)}<span className="dot" />{c.lessonCount} bài<span className="dot" />{c.learners} người học</span>
      </div>
      <div className="cc-price nowrap"><Price c={c} /></div>
    </Link>
  );
}
