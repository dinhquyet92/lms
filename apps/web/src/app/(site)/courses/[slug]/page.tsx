import type { Metadata } from 'next';
import Link from 'next/link';
import { Award, Check, ChevronDown, CirclePlay, ClipboardCheck, FileText, Infinity as Inf, Smartphone } from 'lucide-react';
import { CourseArt } from '@lms/ui/art';
import { categoryIcon } from '@/components/categoryIcon';
import { date, duration, initials } from '@lms/ui/format';
import { CourseBuyBox, PrivateCourseGate } from '@/components/EnrollActions';
import { publicApi, trySafe } from '@/lib/server';

interface Detail {
  id: string; slug: string; title: string; summary: string; description: string; instructor: string; level: string; category: string;
  coverColor: string; accessMode: string; priceVnd: number; lessonCount: number; totalMinutes: number; learners: number; updatedAt: string;
  outcomes: string[]; requirements: string[]; version: number; hasAccess: boolean;
  bundles: { slug: string; title: string; priceVnd: number; listTotalVnd: number; courses: string[] }[];
  sections: { id: string; title: string; lessons: { id: string; title: string; kind: string; durationSec: number; isPreview: boolean; questionCount: number }[] }[];
}

// Trang dựng sẵn cho mọi người (ISR): dữ liệu công khai, làm mới sau 5 phút hoặc ngay khi API báo khóa đổi.
// Phần theo người xem (đã có quyền học, đã trong giỏ) do CourseBuyBox hỏi riêng trong trình duyệt.
export const revalidate = 300;
export const dynamicParams = true;
export async function generateStaticParams() { return []; }

const load = (slug: string) => trySafe(publicApi<Detail>(`/courses/${encodeURIComponent(slug)}`, { revalidate: 300, tags: [`course:${slug}`, 'catalog'] }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const c = await load((await params).slug);
  return c ? { title: c.title, description: c.summary } : { title: 'Không tìm thấy khóa học', robots: { index: false } };
}

const KIND = { VIDEO: CirclePlay, TEXT: FileText, QUIZ: ClipboardCheck } as const;
const mins = (s: number) => `${Math.max(1, Math.round(s / 60))} phút`;

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const c = await load(slug);
  // Không thấy ở chế độ công khai: có thể là khóa riêng của đơn vị, người đã có quyền học thì được chuyển vào học
  if (!c) return <PrivateCourseGate slug={slug} />;
  const lessons = c.sections.flatMap((s) => s.lessons);
  const quizzes = lessons.filter((l) => l.kind === 'QUIZ').length;
  const videos = lessons.filter((l) => l.kind === 'VIDEO').length;
  // Bài học thử mở được cho người chưa có quyền học (cần đăng nhập; khách được đưa tới trang đăng nhập rồi quay lại)
  const canTry = c.accessMode !== 'PRIVATE';
  const firstTry = canTry ? lessons.find((l) => l.isPreview) : undefined;
  const tryHref = (id: string) => `/learn/${c.slug}?lesson=${id}`;
  // Dữ liệu cấu trúc schema.org Course cho Google
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Course', name: c.title, description: c.summary, inLanguage: 'vi',
    provider: { '@type': 'Organization', name: 'Học Viện LMS' },
    offers: { '@type': 'Offer', category: c.accessMode === 'FREE' ? 'Free' : 'Paid', price: c.accessMode === 'FREE' ? 0 : c.priceVnd, priceCurrency: 'VND' },
    hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'Online', instructor: { '@type': 'Person', name: c.instructor } },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <section className="course-hero">
        <div className="in">
          <div>
            <div className="crumbs"><Link href="/search">Khóa học</Link> › <Link href={`/search?category=${encodeURIComponent(c.category)}`}>{c.category}</Link></div>
            <h1>{c.title}</h1>
            <p className="lead">{c.summary}</p>
            <div className="meta">
              <span>Giảng viên <b>{c.instructor}</b></span>
              <span><b>{c.learners}</b> người học</span>
              <span>Trình độ <b>{c.level}</b></span>
              <span>Cập nhật {date(c.updatedAt)}</span>
            </div>
          </div>
        </div>
      </section>
      <div className="course-main">
        <div>
          {c.outcomes.length > 0 && (
            <div className="learn-box">
              <h2 style={{ fontSize: 22 }}>Bạn sẽ học được</h2>
              <ul>{c.outcomes.map((o) => <li key={o}><Check size={18} />{o}</li>)}</ul>
            </div>
          )}
          <h2 style={{ fontSize: 22, marginTop: 40 }}>Nội dung khóa học</h2>
          <p className="small muted" style={{ marginTop: 6 }}>{c.sections.length} chương<span className="dot" />{lessons.length} bài<span className="dot" />Tổng {duration(c.totalMinutes)}</p>
          <div className="curr">
            {c.sections.map((s, i) => (
              <details key={s.id} open={i === 0}>
                <summary><span className="row-sm"><ChevronDown size={18} className="chev" />{s.title}</span><span className="small muted">{s.lessons.length} bài<span className="dot" />{mins(s.lessons.reduce((a, l) => a + l.durationSec, 0))}</span></summary>
                {s.lessons.map((l) => {
                  const Icon = KIND[l.kind as keyof typeof KIND] ?? FileText;
                  return (
                    <div className="les" key={l.id}>
                      <Icon size={16} className="k" />
                      <span>{l.title}{l.isPreview && (canTry
                        ? <Link href={tryHref(l.id)} className="tag tag-brand try" style={{ marginLeft: 8 }}>Học thử</Link>
                        : <span className="tag tag-brand" style={{ marginLeft: 8 }}>Học thử</span>)}</span>
                      <span className="small muted nowrap">{l.kind === 'QUIZ' ? `${l.questionCount} câu hỏi` : mins(l.durationSec)}</span>
                    </div>
                  );
                })}
              </details>
            ))}
          </div>
          {c.requirements.length > 0 && (<><h2 style={{ fontSize: 22, marginTop: 40 }}>Yêu cầu</h2><ul className="bullets" style={{ marginTop: 10 }}>{c.requirements.map((r) => <li key={r}>{r}</li>)}</ul></>)}
          <h2 style={{ fontSize: 22, marginTop: 40 }}>Mô tả</h2>
          <p className="sub" style={{ whiteSpace: 'pre-line', marginTop: 10, lineHeight: 1.7 }}>{c.description}</p>
          <h2 style={{ fontSize: 22, marginTop: 40 }}>Giảng viên</h2>
          <div className="instructor"><span className="avatar">{initials(c.instructor)}</span><div><div className="strong">{c.instructor}</div><div className="small muted">{c.category}</div></div></div>
        </div>
        <aside className="buy-box">
          <div className="art"><CourseArt slug={c.slug} color={c.coverColor} label={c.title} icon={categoryIcon(c.category)} /></div>
          <div className="in">
            <CourseBuyBox slug={c.slug} mode={c.accessMode} priceVnd={c.priceVnd} previewCount={lessons.filter((l) => l.isPreview).length}
              tryHref={firstTry ? tryHref(firstTry.id) : null} bundles={c.bundles ?? []} />
            <ul className="includes">
              <li><CirclePlay size={18} />{videos} video bài giảng, tổng {duration(c.totalMinutes)}</li>
              <li><FileText size={18} />{lessons.length - videos - quizzes} bài đọc</li>
              {quizzes > 0 && <li><ClipboardCheck size={18} />{quizzes} bài kiểm tra</li>}
              <li><Smartphone size={18} />Học trên máy tính và điện thoại</li>
              <li><Inf size={18} />{c.accessMode === 'PAID' ? 'Học không giới hạn thời gian' : 'Học theo thời hạn được cấp'}</li>
              <li><Award size={18} />Chứng chỉ hoàn thành có mã xác minh</li>
            </ul>
            <hr className="divider" />
            <p className="small"><span className="strong">Đào tạo cho đội ngũ?</span> <Link href="/business">Mua theo số suất cho doanh nghiệp</Link></p>
            <p className="small" style={{ marginTop: 6 }}>Có mã từ công ty? <Link href="/activate">Nhập mã kích hoạt</Link></p>
          </div>
        </aside>
      </div>
    </>
  );
}
