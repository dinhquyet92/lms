'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/**
 * Trình phát HLS (hls.js). Khóa giải mã gửi kèm cookie phiên. Hình mờ email người học chạy quanh khung hình
 * để truy được nguồn nếu bị quay màn hình. Vị trí xem gửi về máy chủ mỗi 15 giây (máy chủ ghi vào Valkey).
 */
export function VideoPlayer({ slug, lessonId, src, startAt, watermark, onTime, onEnded }: {
  slug: string; lessonId: string; src: string; startAt: number; watermark: string; onTime: (s: number) => void; onEnded: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [wm, setWm] = useState({ top: '12%', left: '8%' });
  useEffect(() => {
    const v = ref.current!;
    let hls: any;
    (async () => {
      const Hls = (await import('hls.js')).default;
      if (Hls.isSupported()) {
        hls = new Hls({ xhrSetup: (xhr: XMLHttpRequest) => { xhr.withCredentials = true; } });
        hls.loadSource(src);
        hls.attachMedia(v);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) v.src = src;
      v.addEventListener('loadedmetadata', () => { if (startAt > 3 && startAt < v.duration - 3) v.currentTime = startAt; }, { once: true });
    })();
    return () => hls?.destroy();
  }, [src, startAt]);
  useEffect(() => {
    const move = setInterval(() => setWm({ top: `${8 + Math.random() * 75}%`, left: `${5 + Math.random() * 60}%` }), 8000);
    const beat = setInterval(() => {
      const v = ref.current;
      if (v && !v.paused) void api(`/learn/${slug}/lessons/${lessonId}/heartbeat`, { body: { positionSec: Math.floor(v.currentTime) } }).catch(() => {});
    }, 15000);
    return () => { clearInterval(move); clearInterval(beat); };
  }, [slug, lessonId]);
  return (
    <>
      <video ref={ref} controls playsInline controlsList="nodownload" onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)} onEnded={onEnded} onContextMenu={(e) => e.preventDefault()} />
      <span className="wm" style={wm} aria-hidden="true">{watermark}</span>
    </>
  );
}
