'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { api } from '@/lib/api';
import { VideoPlayer } from './VideoPlayer';
import { QuizView } from './QuizView';
import { Notes } from './Notes';
import { Discussion } from './Discussion';

export function LessonView({ slug, lesson, next, prev, courseDone }: { slug: string; lesson: any; next: any; prev: any; courseDone: boolean }) {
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
          <VideoPlayer slug={slug} lessonId={lesson.id} src={lesson.playlistUrl} startAt={lesson.positionSec} watermark={lesson.watermark} onTime={setPos} onEnded={() => !done && complete(false)} />
        </div>
      )}
      {lesson.kind === 'QUIZ' ? (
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
