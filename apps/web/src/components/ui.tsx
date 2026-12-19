'use client';
import Link from 'next/link';
import { MODE_LABEL, vnd } from '@/lib/api';

export function ModeBadge({ mode }: { mode: string }) {
  return <span className={`badge ${mode.toLowerCase()}`}>{MODE_LABEL[mode] ?? mode}</span>;
}
export function Price({ mode, price }: { mode: string; price: number }) {
  if (mode === 'FREE') return <span className="price" style={{ color: 'var(--ok)' }}>Miễn phí</span>;
  if (mode === 'PRIVATE') return <span className="muted small">Theo dự án</span>;
  return <span className="price">{vnd(price)}</span>;
}
export function Bar({ pct }: { pct: number }) {
  return <div className="progress"><div style={{ width: `${Math.min(100, pct)}%` }} /></div>;
}
export function ErrorBox({ error }: { error?: string | null }) {
  return error ? <div className="alert err">{error}</div> : null;
}
export function Loading() {
  return <div className="empty">Đang tải…</div>;
}
export function CourseCard({ c }: { c: any }) {
  return (
    <Link href={`/courses/${c.slug}`} className="course-card">
      <div className="cover" style={{ background: c.coverColor }}><span>{c.title}</span></div>
      <div className="course-body">
        <div className="row"><ModeBadge mode={c.accessMode} /><span className="muted small">{c.level} · {c.lessonCount} bài · {c.totalMinutes} phút</span></div>
        <p className="sub small">{c.summary}</p>
        <div className="course-foot"><span className="muted small">{c.instructor}</span><Price mode={c.accessMode} price={c.priceVnd} /></div>
      </div>
    </Link>
  );
}
