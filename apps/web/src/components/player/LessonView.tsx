'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Check, Lock } from 'lucide-react';
import { api } from '@/lib/api';
import { VideoPlayer } from './VideoPlayer';
import { QuizView } from './QuizView';
import { Notes } from './Notes';
import { Discussion } from './Discussion';

/** Khung mời mua khi đang học thử. */
function TrialCta({ slug, buyLabel, lockedCount, text }: { slug: string; buyLabel: string; lockedCount: number; text?: string }) {
  return (
    <div className="notice notice-info trial-cta" role="note">
      <span>{text ?? `Bạn đang học thử. ${buyLabel} để mở ${lockedCount} bài còn lại, lưu tiến độ, làm bài kiểm tra và nhận chứng chỉ.`}</span>
      <Link href={`/courses/${slug}`} className="btn btn-sm">{buyLabel}</Link>
    </div>
  );
}

export function LessonView({ slug, lesson, next, prev, courseDone, preview = false, buyLabel = 'Mua khóa học', lockedCount = 0 }: {
  slug: string; lesson: any; next: any; prev: any; courseDone: boolean; preview?: boolean; buyLabel?: string; lockedCount?: number;
}) {
  const router = useRouter();
  const [tab, setTab] = useState(lesson.kind === 'TEXT' ? 'overview' : 'overview');
  const [done, setDone] = useState<boolean>(lesson.done);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pos, setPos] = useState(lesson.positionSec ?? 0);

  const complete = async (goNext = true) => {
    setBusy(true);
    try {
      const r = await api<{ completedCourse: boolean }>(`/learn/${slug}/lessons/${lesson.id}/complete`, { method: 'POST' });
      setDone(true);
      if (r.completedCourse && !courseDone) setToast('Chúc mừng! Bạn đã hoàn thành khóa học. Chứng chỉ đang được tạo.');
      if (goNext && next) router.push(`/learn/${slug}?lesson=${next.id}`);
      router.refresh();
    } finally { setBusy(false); }
  };

  return (
    <>
      {lesson.kind === 'VIDEO' && lesson.playlistUrl && (
        <div className="stage">
          <VideoPlayer slug={slug} lessonId={lesson.id} src={lesson.playlistUrl} startAt={lesson.positionSec} watermark={lesson.watermark} onTime={setPos}
            trackProgress={!preview} onEnded={() => !preview && !done && complete(false)} />
        </div>
      )}
      {preview ? (
        <div className="lesson-pane">
          <div className="stack-lg">
            <h2 style={{ fontSize: 26 }}>{lesson.title}</h2>
            {lesson.kind === 'QUIZ' ? (
              <div className="notice notice-warn"><Lock size={18} /><span>Bài kiểm tra gồm {lesson.quiz?.questionCount ?? 0} câu, cần đạt {lesson.quiz?.passPercent ?? 0}% để qua. Bạn cần {buyLabel.toLowerCase()} để làm bài.</span></div>
            ) : (
              <div className="body" style={{ whiteSpace: 'pre-line', fontSize: 16, lineHeight: 1.75, color: 'var(--ink-2)' }}>{lesson.body}</div>
            )}
            <TrialCta slug={slug} buyLabel={buyLabel} lockedCount={lockedCount} />
            <div className="row">
              {next && <Link className="btn btn-ghost" href={`/learn/${slug}?lesson=${next.id}`}>Bài học thử tiếp theo <ArrowRight size={16} /></Link>}
              {prev && <Link className="btn btn-text" href={`/learn/${slug}?lesson=${prev.id}`}>Bài học thử trước</Link>}
            </div>
          </div>
        </div>
      ) : lesson.kind === 'QUIZ' ? (
        <div className="reader"><QuizView slug={slug} lesson={lesson} onPassed={() => { setDone(true); router.refresh(); }} next={next} /></div>
      ) : (
        <>
          <div className="lesson-tabs tabs" role="tablist">
            {[['overview', lesson.kind === 'TEXT' ? 'Bài đọc' : 'Tổng quan'], ['notes', 'Ghi chú'], ['qa', 'Hỏi đáp']].map(([k, t]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
            ))}
          </div>
          <div className="lesson-pane">
            {tab === 'overview' && (
              <div className="stack-lg">
                <h2 style={{ fontSize: 26 }}>{lesson.title}</h2>
                <div className="body" style={{ whiteSpace: 'pre-line', fontSize: 16, lineHeight: 1.75, color: 'var(--ink-2)' }}>{lesson.body}</div>
                <div className="row">
                  {done ? <span className="tag tag-ok" style={{ height: 32, fontSize: 13 }}><Check size={16} />Đã hoàn thành</span>
                    : <button className="btn" disabled={busy} onClick={() => complete(true)}>Đánh dấu hoàn thành{next ? ' và học tiếp' : ''}</button>}
                  {done && next && <Link className="btn btn-ghost" href={`/learn/${slug}?lesson=${next.id}`}>Bài tiếp theo <ArrowRight size={16} /></Link>}
                  {prev && <Link className="btn btn-text" href={`/learn/${slug}?lesson=${prev.id}`}>Bài trước</Link>}
                </div>
              </div>
            )}
            {tab === 'notes' && <Notes slug={slug} lessonId={lesson.id} currentSec={Math.floor(pos)} />}
            {tab === 'qa' && <Discussion slug={slug} lessonId={lesson.id} />}
          </div>
        </>
      )}
      {toast && <div className="toast" role="status" onClick={() => setToast(null)}>{toast}</div>}
    </>
  );
}
