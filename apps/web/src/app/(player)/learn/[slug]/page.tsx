import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChevronDown, ChevronLeft, ClipboardCheck, ClipboardList, Package, CirclePlay, FileText, Award, Lock, BarChart3, Library } from 'lucide-react';
import { LibraryItem } from '@/components/player/LibraryRefs';
import { dateTime } from '@lms/ui/format';
import { LessonView } from '@/components/player/LessonView';
import { getMe, serverApi, ServerApiError } from '@/lib/server';

export const metadata = { title: 'Học', robots: { index: false } };

const KIND = { VIDEO: CirclePlay, TEXT: FileText, QUIZ: ClipboardCheck, ASSIGNMENT: ClipboardList, PACKAGE: Package } as const;
const KIND_TEXT: Record<string, string> = { QUIZ: 'Bài kiểm tra', ASSIGNMENT: 'Bài tập', PACKAGE: 'Bài tương tác' };
const mins = (s: number) => `${Math.max(1, Math.round(s / 60))} phút`;

export default async function Learn({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ lesson?: string; view?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const want = sp.lesson;
  const me = await getMe();
  // Khách chưa đăng nhập (kể cả khi bấm "Học thử"): đăng nhập hoặc tạo tài khoản rồi quay lại đúng bài
  if (!me) redirect(`/login?next=${encodeURIComponent(`/learn/${slug}${want ? `?lesson=${want}` : ''}`)}`);
  let course: any;
  try { course = await serverApi(`/learn/${encodeURIComponent(slug)}`); }
  catch (e) { if (e instanceof ServerApiError && e.status === 403) redirect(`/courses/${slug}`); if (e instanceof ServerApiError && e.status === 404) notFound(); throw e; }
  const preview = !!course.preview;
  const all = course.sections.flatMap((s: any) => s.lessons);
  // Học thử: chỉ đi qua các bài học thử, bài khác bị khóa.
  // Đã có quyền học: bài chưa đủ điều kiện vẫn mở được để xem lý do, nhưng không tự chọn làm bài hiện tại.
  const unlocked = all.filter((l: any) => !l.locked);
  const nav = preview ? unlocked : all;
  const cur = nav.find((l: any) => l.id === want) ?? unlocked.find((l: any) => l.id === course.lastLessonId && !l.done) ?? unlocked.find((l: any) => !l.done) ?? unlocked[0] ?? nav[0];
  const grades = !preview && sp.view === 'grades' ? await serverApi(`/learn/${encodeURIComponent(slug)}/grades`) : null;
  const library = !preview && sp.view === 'library' && course.libraryCount ? await serverApi(`/learn/${encodeURIComponent(slug)}/library`) : null;
  const lesson = grades || library ? null : await serverApi(`/learn/${encodeURIComponent(slug)}/lessons/${cur.id}`);
  const idx = nav.findIndex((l: any) => l.id === cur.id);
  const hasGraded = all.some((l: any) => l.kind === 'QUIZ' || l.kind === 'ASSIGNMENT');
  const pct = course.total ? Math.round((course.completed / course.total) * 100) : 0;
  return (
    <div className="player-shell">
      <a href="#main" className="skip-link">Bỏ qua tới bài học</a>
      <header className="player-top">
        {preview
          ? <Link href={`/courses/${slug}`} className="row-sm" aria-label="Về trang khóa học"><ChevronLeft size={20} /></Link>
          : <Link href="/my-learning" className="row-sm" aria-label="Về Học của tôi"><ChevronLeft size={20} /></Link>}
        <span className="t">{course.title}</span>
        {preview
          ? <>
              <span className="trial">Đang học thử</span>
              <Link href={`/courses/${slug}`} className="btn btn-sm" style={{ background: '#fff', color: '#1c1d1f' }}>{course.accessMode === 'FREE' ? 'Đăng ký học' : 'Mua khóa học'}</Link>
            </>
          : <span className="prog"><span className="ring" style={{ ['--p' as any]: pct }} aria-hidden="true" />{course.completed}/{course.total} bài</span>}
        {!preview && hasGraded && <Link href={grades ? `/learn/${slug}?lesson=${cur.id}` : `/learn/${slug}?view=grades`} className="btn btn-sm btn-ghost" style={{ color: '#fff' }} aria-label={grades ? 'Về bài học' : 'Điểm của tôi'}><BarChart3 size={16} aria-hidden="true" /><span className="lbl">{grades ? 'Về bài học' : 'Điểm của tôi'}</span></Link>}
        {!preview && course.libraryCount > 0 && <Link href={library ? `/learn/${slug}?lesson=${cur.id}` : `/learn/${slug}?view=library`} className="btn btn-sm btn-ghost" style={{ color: '#fff' }} aria-label={library ? 'Về bài học' : 'Tài liệu thư viện'}><Library size={16} aria-hidden="true" /><span className="lbl">{library ? 'Về bài học' : 'Tài liệu thư viện'}</span></Link>}
        {course.certificate && <Link href={`/certificates/${course.certificate.code}`} className="btn btn-sm" style={{ background: '#fff', color: '#1c1d1f' }} aria-label="Chứng chỉ"><Award size={16} aria-hidden="true" /><span className="lbl">Chứng chỉ</span></Link>}
      </header>
      <div className="player-body">
        <main id="main" tabIndex={-1}>
          {grades ? <Grades slug={slug} g={grades} /> : library ? <ReadingList slug={slug} d={library} /> : (
          <LessonView key={cur.id} slug={slug} lesson={lesson} next={nav[idx + 1] ?? null} prev={nav[idx - 1] ?? null} courseDone={!!course.certificate}
            preview={preview} buyLabel={course.accessMode === 'FREE' ? 'Đăng ký học' : 'Mua khóa học'} lockedCount={all.length - unlocked.length} />)}
        </main>
        <aside className="outline" aria-label="Nội dung khóa học">
          <div className="outline-head">Nội dung khóa học</div>
          <div className="outline-scroll">
            {course.sections.map((s: any, si: number) => {
              const done = s.lessons.filter((l: any) => l.done).length;
              const open = s.lessons.some((l: any) => l.id === cur.id);
              return (
                <details key={s.id} open={open || si === 0}>
                  <summary><b>Chương {si + 1}: {s.title}</b><span>{preview ? `${s.lessons.length} bài` : `${done}/${s.lessons.length}`}<span className="dot" />{mins(s.lessons.reduce((a: number, l: any) => a + l.durationSec, 0))} <ChevronDown size={12} style={{ display: 'inline' }} /></span></summary>
                  {s.lessons.map((l: any, li: number) => {
                    const Icon = KIND[l.kind as keyof typeof KIND] ?? FileText;
                    if (l.locked && preview) return (
                      <div key={l.id} className="l locked" title="Mua khóa học để mở bài này">
                        <span className="tick"><Lock size={14} /></span>
                        <span className="grow">{li + 1}. {l.title}<br /><span className="tiny muted row-sm" style={{ gap: 4 }}><Icon size={13} />{KIND_TEXT[l.kind] ?? mins(l.durationSec)}</span></span>
                      </div>
                    );
                    if (l.locked) return (
                      <Link key={l.id} href={`/learn/${slug}?lesson=${l.id}`} className={`l cond ${l.id === cur.id ? 'on' : ''}`} title={l.lockReason ?? 'Chưa mở'}>
                        <span className="tick" aria-label="Chưa mở"><Lock size={14} /></span>
                        <span className="grow">{li + 1}. {l.title}<br /><span className="tiny muted">{l.unlockAt ? `Mở lúc ${dateTime(l.unlockAt)}` : 'Chưa mở'}</span></span>
                      </Link>
                    );
                    return (
                      <Link key={l.id} href={`/learn/${slug}?lesson=${l.id}`} className={`l ${l.id === cur.id ? 'on' : ''}`}>
                        <span className={`tick ${l.done ? 'done' : ''}`}>{l.done && <svg width="12" height="12" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10" stroke="currentColor" strokeWidth="3" fill="none" /></svg>}</span>
                        <span className="grow">{li + 1}. {l.title}{preview && <span className="tag tag-brand" style={{ marginLeft: 6 }}>Học thử</span>}<br /><span className="tiny muted row-sm" style={{ gap: 4 }}><Icon size={13} />{KIND_TEXT[l.kind] ?? mins(l.durationSec)}</span></span>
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

/** Danh mục tài liệu thư viện số của cả khóa, theo chương và bài. */
function ReadingList({ slug, d }: { slug: string; d: any }) {
  return (
    <div className="reader">
      <div className="stack-lg">
        <div>
          <h2 style={{ fontSize: 26 }}>Tài liệu thư viện số</h2>
          <p className="small muted" style={{ marginTop: 6 }}>{d.total} tài liệu từ {d.libraryName} mà giảng viên chọn cho khóa này. Tài liệu mở trên trang thư viện, trong thẻ mới; tài liệu hạn chế cần đăng nhập bằng tài khoản thư viện.</p>
        </div>
        {d.sections.map((s: any) => (
          <section key={s.id} className="stack">
            <h3 style={{ fontSize: 18 }}>{s.title}</h3>
            {s.lessons.map((l: any) => (
              <div key={l.id} className="res-box">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <Link className="strong" href={`/learn/${slug}?lesson=${l.id}`}>{l.title}</Link>
                  {l.locked && <span className="tag"><Lock size={12} />Bài chưa mở</span>}
                </div>
                <ul className="res-list lib-list">{l.items.map((r: any) => <LibraryItem key={r.id} r={r} />)}</ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Điểm của chính học viên: điểm cao nhất từng bài có điểm, điểm tổng theo trọng số, điều kiện chứng chỉ. */
function Grades({ slug, g }: { slug: string; g: any }) {
  return (
    <div className="reader">
      <div className="stack-lg">
        <h2 style={{ fontSize: 26 }}>Điểm của tôi</h2>
        <div className="card card-pad">
          <dl className="kv">
            <dt>Điểm tổng</dt><dd><b style={{ fontSize: 22 }}>{g.percent ?? 0}%</b></dd>
            <dt>Điều kiện chứng chỉ</dt><dd>{g.minGradePercent ? `Học xong mọi bài và điểm tổng từ ${g.minGradePercent}%` : 'Học xong mọi bài'}</dd>
          </dl>
        </div>
        <table className="table">
          <thead><tr><th>Bài</th><th className="right">Trọng số</th><th className="right">Điểm cao nhất</th></tr></thead>
          <tbody>{g.items.map((i: any) => (
            <tr key={i.lessonId}><td><Link href={`/learn/${slug}?lesson=${i.lessonId}`}>{i.title}</Link> <span className="tiny muted">{KIND_TEXT[i.kind]}</span></td>
              <td className="right num">{i.weight}</td><td className="right num">{i.best === null ? <span className="muted">Chưa làm</span> : `${i.best}%`}</td></tr>
          ))}</tbody>
        </table>
        <p className="small muted">Điểm tổng tính theo trọng số; bài chưa làm tính 0. Bài đang chờ chấm chưa có trong bảng.</p>
      </div>
    </div>
  );
}
