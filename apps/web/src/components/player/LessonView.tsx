'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ArrowRight, Check, Lock } from 'lucide-react';
import { api } from '@/lib/api';
import { VideoPlayer } from './VideoPlayer';
import { QuizView } from './QuizView';
import { AssignmentView } from './AssignmentView';
import { PackageView } from './PackageView';
import { dateTime } from '@lms/ui/format';
import { Notes } from './Notes';
import { Discussion } from './Discussion';
import { LessonBody, Resources, Transcript, useReadCountdown, WatchProgress } from './LessonExtras';
import { LibraryRefs } from './LibraryRefs';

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
  const [watched, setWatched] = useState<number>(lesson.completion?.watchedPercent ?? 0);
  const [err, setErr] = useState<string | null>(null);
  const seekRef = useRef<((s: number) => void) | null>(null);
  const needWatch: number = lesson.completion?.minWatchPercent ?? 0;
  const readLeft = useReadCountdown(lesson.completion?.readRemainingSec ?? 0);
  const blocked = !done && ((needWatch > 0 && watched < needWatch) || readLeft > 0);
  const captions = lesson.captions ?? [];

  const complete = async (goNext = true, positionSec?: number) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ completedCourse: boolean }>(`/learn/${slug}/lessons/${lesson.id}/complete`, { body: positionSec !== undefined ? { positionSec } : {} });
      setDone(true);
      if (r.completedCourse && !courseDone) setToast('Chúc mừng! Bạn đã hoàn thành khóa học. Chứng chỉ đang được tạo.');
      if (goNext && next) router.push(`/learn/${slug}?lesson=${next.id}`);
      router.refresh();
    } catch (e: any) {
      // Phát hết nhưng chưa xem đủ (đã tua): báo nhẹ, không coi là lỗi
      setErr(e.message);
    } finally { setBusy(false); }
  };

  if (lesson.locked) return (
    <div className="lesson-pane">
      <div className="lock-screen" role="status">
        <div className="lock-ico"><Lock size={28} aria-hidden="true" /></div>
        <h2 style={{ fontSize: 24 }}>{lesson.title}</h2>
        <p style={{ marginTop: 8 }}>Bài này chưa mở. {lesson.lockReason}</p>
        {lesson.unlockAt && <p className="small muted">Mở lúc {dateTime(lesson.unlockAt)}.</p>}
        <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
          {prev && <Link className="btn btn-ghost" href={`/learn/${slug}?lesson=${prev.id}`}>Về bài trước</Link>}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {lesson.kind === 'VIDEO' && lesson.playlistUrl && (
        <div className="stage">
          <VideoPlayer slug={slug} lessonId={lesson.id} src={lesson.playlistUrl} startAt={lesson.positionSec} watermark={lesson.watermark} onTime={setPos}
            captions={captions} seekRef={seekRef} onWatched={setWatched}
            trackProgress={!preview} onEnded={(p) => !preview && !done && complete(false, p)} />
        </div>
      )}
      {preview ? (
        <div className="lesson-pane">
          <div className="stack-lg">
            <h2 style={{ fontSize: 26 }}>{lesson.title}</h2>
            {lesson.kind === 'PACKAGE' ? (
              <div className="notice notice-warn"><Lock size={18} /><span>Đây là bài học tương tác có ghi kết quả. Bạn cần {buyLabel.toLowerCase()} để học bài này.</span></div>
            ) : lesson.kind === 'ASSIGNMENT' ? (
              <div className="notice notice-warn"><Lock size={18} /><span>Đây là bài tập có chấm điểm. Bạn cần {buyLabel.toLowerCase()} để xem đề và nộp bài.</span></div>
            ) : lesson.kind === 'QUIZ' ? (
              <div className="notice notice-warn"><Lock size={18} /><span>Bài kiểm tra gồm {lesson.quiz?.questionCount ?? 0} câu, cần đạt {lesson.quiz?.passPercent ?? 0}% để qua. Bạn cần {buyLabel.toLowerCase()} để làm bài.</span></div>
            ) : (
              <LessonBody html={lesson.bodyHtml} />
            )}
            {lesson.resourceCount > 0 && <p className="small muted">Bài này có {lesson.resourceCount} tài liệu đính kèm, tải được sau khi {buyLabel.toLowerCase()}.</p>}
            {lesson.libraryCount > 0 && <p className="small muted">Bài này có {lesson.libraryCount} tài liệu thư viện số, mở được sau khi {buyLabel.toLowerCase()}.</p>}
            <TrialCta slug={slug} buyLabel={buyLabel} lockedCount={lockedCount} />
            <div className="row">
              {next && <Link className="btn btn-ghost" href={`/learn/${slug}?lesson=${next.id}`}>Bài học thử tiếp theo <ArrowRight size={16} /></Link>}
              {prev && <Link className="btn btn-text" href={`/learn/${slug}?lesson=${prev.id}`}>Bài học thử trước</Link>}
            </div>
          </div>
        </div>
      ) : lesson.kind === 'PACKAGE' && lesson.package ? (
        <div className="reader" style={{ maxWidth: 1100 }}><PackageView slug={slug} lesson={lesson} next={next} /></div>
      ) : lesson.kind === 'ASSIGNMENT' && lesson.assignment ? (
        <div className="reader"><AssignmentView slug={slug} lesson={lesson} next={next} /></div>
      ) : lesson.kind === 'QUIZ' ? (
        <div className="reader"><QuizView slug={slug} lesson={lesson} onPassed={() => { setDone(true); router.refresh(); }} next={next} /></div>
      ) : (
        <>
          <div className="lesson-tabs tabs" role="tablist">
            {[['overview', lesson.kind === 'TEXT' ? 'Bài đọc' : 'Tổng quan'], ...(captions.length ? [['transcript', 'Bản chép lời']] : []), ['notes', 'Ghi chú'], ['qa', 'Hỏi đáp']].map(([k, t]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
            ))}
          </div>
          <div className="lesson-pane">
            {tab === 'overview' && (
              <div className="stack-lg">
                <h2 style={{ fontSize: 26 }}>{lesson.title}</h2>
                <LessonBody html={lesson.bodyHtml} />
                <Resources items={lesson.resources} />
                <LibraryRefs items={lesson.library} readingListHref={`/learn/${slug}?view=library`} />
                {!done && needWatch > 0 && <WatchProgress percent={watched} need={needWatch} />}
                {!done && readLeft > 0 && <p className="small muted" role="status">Bạn có thể đánh dấu hoàn thành sau {readLeft} giây nữa.</p>}
                {err && <div className="notice notice-warn" role="alert">{err}</div>}
                <div className="row">
                  {done ? <span className="tag tag-ok" style={{ height: 32, fontSize: 13 }}><Check size={16} />Đã hoàn thành</span>
                    : <button className="btn" disabled={busy || blocked} onClick={() => complete(true)}>Đánh dấu hoàn thành{next ? ' và học tiếp' : ''}</button>}
                  {done && next && <Link className="btn btn-ghost" href={`/learn/${slug}?lesson=${next.id}`}>Bài tiếp theo <ArrowRight size={16} /></Link>}
                  {prev && <Link className="btn btn-text" href={`/learn/${slug}?lesson=${prev.id}`}>Bài trước</Link>}
                </div>
              </div>
            )}
            {tab === 'transcript' && <Transcript slug={slug} lessonId={lesson.id} captions={captions} current={pos} onSeek={(s) => seekRef.current?.(s)} />}
            {tab === 'notes' && <Notes slug={slug} lessonId={lesson.id} currentSec={Math.floor(pos)} />}
            {tab === 'qa' && <Discussion slug={slug} lessonId={lesson.id} />}
          </div>
        </>
      )}
      {toast && <div className="toast" role="status" onClick={() => setToast(null)}>{toast}</div>}
    </>
  );
}
