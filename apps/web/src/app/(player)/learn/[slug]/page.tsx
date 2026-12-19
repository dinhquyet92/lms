import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChevronDown, ChevronLeft, ClipboardCheck, CirclePlay, FileText, Award } from 'lucide-react';
import { LessonView } from '@/components/player/LessonView';
import { getMe, serverApi, ServerApiError } from '@/lib/server';

export const metadata = { title: 'Học', robots: { index: false } };

const KIND = { VIDEO: CirclePlay, TEXT: FileText, QUIZ: ClipboardCheck } as const;
const mins = (s: number) => `${Math.max(1, Math.round(s / 60))} phút`;

export default async function Learn({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ lesson?: string }> }) {
  const { slug } = await params;
  const me = await getMe();
  if (!me) redirect(`/login?next=/learn/${slug}`);
  let course: any;
  try { course = await serverApi(`/learn/${encodeURIComponent(slug)}`); }
  catch (e) { if (e instanceof ServerApiError && e.status === 403) redirect(`/courses/${slug}`); if (e instanceof ServerApiError && e.status === 404) notFound(); throw e; }
  const all = course.sections.flatMap((s: any) => s.lessons);
  const want = (await searchParams).lesson;
  const cur = all.find((l: any) => l.id === want) ?? all.find((l: any) => l.id === course.lastLessonId && !l.done) ?? all.find((l: any) => !l.done) ?? all[0];
  const lesson = await serverApi(`/learn/${encodeURIComponent(slug)}/lessons/${cur.id}`);
  const idx = all.findIndex((l: any) => l.id === cur.id);
  const pct = course.total ? Math.round((course.completed / course.total) * 100) : 0;
  return (
    <div className="player-shell">
      <header className="player-top">
        <Link href="/my-learning" className="row-sm" aria-label="Về Học của tôi"><ChevronLeft size={20} /></Link>
        <span className="t">{course.title}</span>
        <span className="prog"><span className="ring" style={{ ['--p' as any]: pct }} aria-hidden="true" />{course.completed}/{course.total} bài</span>
        {course.certificate && <Link href={`/certificates/${course.certificate.code}`} className="btn btn-sm" style={{ background: '#fff', color: '#1c1d1f' }}><Award size={16} />Chứng chỉ</Link>}
      </header>
      <div className="player-body">
        <main>
          <LessonView key={cur.id} slug={slug} lesson={lesson} next={all[idx + 1] ?? null} prev={all[idx - 1] ?? null} courseDone={!!course.certificate} />
        </main>
        <aside className="outline" aria-label="Nội dung khóa học">
          <div className="outline-head">Nội dung khóa học</div>
          <div className="outline-scroll">
            {course.sections.map((s: any, si: number) => {
              const done = s.lessons.filter((l: any) => l.done).length;
              const open = s.lessons.some((l: any) => l.id === cur.id);
              return (
                <details key={s.id} open={open || si === 0}>
                  <summary><b>Chương {si + 1}: {s.title}</b><span>{done}/{s.lessons.length}<span className="dot" />{mins(s.lessons.reduce((a: number, l: any) => a + l.durationSec, 0))} <ChevronDown size={12} style={{ display: 'inline' }} /></span></summary>
                  {s.lessons.map((l: any, li: number) => {
                    const Icon = KIND[l.kind as keyof typeof KIND] ?? FileText;
                    return (
                      <Link key={l.id} href={`/learn/${slug}?lesson=${l.id}`} className={`l ${l.id === cur.id ? 'on' : ''}`}>
                        <span className={`tick ${l.done ? 'done' : ''}`}>{l.done && <svg width="12" height="12" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10" stroke="currentColor" strokeWidth="3" fill="none" /></svg>}</span>
                        <span className="grow">{li + 1}. {l.title}<br /><span className="tiny muted row-sm" style={{ gap: 4 }}><Icon size={13} />{l.kind === 'QUIZ' ? 'Bài kiểm tra' : mins(l.durationSec)}</span></span>
                      </Link>
                    );
                  })}
                </details>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
