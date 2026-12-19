'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getQuery } from '@/lib/api';
import { Bar, ErrorBox, Loading } from '@/components/ui';

function HlsPlayer({ src, onEnded }: { src: string; onEnded: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current!;
    let hls: any;
    (async () => {
      const Hls = (await import('hls.js')).default;
      if (Hls.isSupported()) {
        // Gửi cookie phiên khi lấy khóa giải mã (cùng nguồn)
        hls = new Hls({ xhrSetup: (xhr: XMLHttpRequest) => { xhr.withCredentials = true; } });
        hls.loadSource(src);
        hls.attachMedia(v);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = src;
      }
    })();
    return () => hls?.destroy();
  }, [src]);
  return <div className="player"><video ref={ref} controls playsInline onEnded={onEnded} /></div>;
}

export default function Learn() {
  const { slug } = useParams<{ slug: string }>();
  const [c, setC] = useState<any>(null);
  const [lesson, setLesson] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadCourse = useCallback(async () => {
    const r = await api(`/learn/${slug}`);
    setC(r);
    return r;
  }, [slug]);

  const open = useCallback(async (id: string) => {
    setLesson(null);
    setLesson(await api(`/learn/${slug}/lessons/${id}`));
    window.history.replaceState(null, '', `/learn/${slug}?lesson=${id}`);
  }, [slug]);

  useEffect(() => {
    loadCourse().then((r) => {
      const all = r.sections.flatMap((s: any) => s.lessons);
      const want = getQuery('lesson');
      const first = all.find((l: any) => l.id === want) ?? all.find((l: any) => !l.done) ?? all[0];
      if (first) void open(first.id);
    }).catch((e) => setErr(e.message));
  }, [loadCourse, open]);

  const complete = async () => {
    await api(`/learn/lessons/${lesson.id}/progress`, { body: { completed: true } });
    const r = await loadCourse();
    setLesson({ ...lesson, done: true });
    const all = r.sections.flatMap((s: any) => s.lessons);
    const idx = all.findIndex((l: any) => l.id === lesson.id);
    if (all[idx + 1]) void open(all[idx + 1].id);
  };

  if (err) return <div className="narrow"><ErrorBox error={err} /><Link href={`/courses/${slug}`}>Xem trang khóa học</Link></div>;
  if (!c) return <Loading />;
  const pct = c.total ? Math.round((c.completed / c.total) * 100) : 0;
  return (
    <>
      <div className="spread" style={{ marginBottom: 14 }}>
        <div><Link href="/me" className="small">← Khóa của tôi</Link><h1 style={{ marginTop: 4 }}>{c.title}</h1></div>
        <div style={{ width: 240 }}><div className="small" style={{ marginBottom: 4 }}>Hoàn thành {c.completed}/{c.total} bài ({pct}%)</div><Bar pct={pct} /></div>
      </div>
      <div className="learn">
        <nav className="learn-side">
          {c.sections.map((s: any) => (
            <div key={s.id}>
              <div className="sec-h">{s.title}</div>
              {s.lessons.map((l: any) => (
                <button key={l.id} className={lesson?.id === l.id ? 'on' : ''} onClick={() => open(l.id)}>
                  <span className={`tick ${l.done ? 'done' : ''}`}>{l.done ? '✓' : ''}</span>
                  <span>{l.title}<br /><span className="muted small">{l.kind === 'VIDEO' ? 'Video' : 'Bài đọc'} · {Math.round(l.durationSec / 60)} phút</span></span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <section className="card">
          {!lesson ? <Loading /> : (
            <>
              {lesson.playlistUrl && <HlsPlayer src={lesson.playlistUrl} onEnded={() => !lesson.done && complete()} />}
              <div className="spread" style={{ margin: '16px 0 10px' }}>
                <h2 style={{ margin: 0 }}>{lesson.title}</h2>
                {lesson.done ? <span className="badge ok">Đã hoàn thành</span> : <button className="btn ok" onClick={complete}>Đánh dấu hoàn thành</button>}
              </div>
              {lesson.playlistUrl && <p className="hint">Video mẫu, đóng gói HLS mã hóa AES-128; khóa giải mã chỉ cấp cho người đang đăng nhập và có quyền học.</p>}
              <div className="lesson-body sub">{lesson.body}</div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
