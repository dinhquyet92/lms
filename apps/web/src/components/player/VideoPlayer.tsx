'use client';
import { useEffect, useRef, useState } from 'react';
import { Maximize, Minimize } from 'lucide-react';
import { api } from '@/lib/api';

/** Chữ ký URL video hết hạn sau 10 phút; xin chữ ký mới sớm hơn thế. */
const REFRESH_MS = 8 * 60_000;

/** Thay chữ ký `t` trong mọi URL video của LMS bằng chữ ký mới nhất. */
function withToken(url: string, t: string) {
  const u = new URL(url, window.location.href);
  if (!u.pathname.startsWith('/api/media/')) return url;
  u.searchParams.set('t', t);
  return u.toString();
}

/**
 * Trình phát HLS (hls.js; Safari dùng trình phát sẵn có).
 * - Khóa giải mã gửi kèm cookie phiên.
 * - Chữ ký URL được xin lại định kỳ và khi gặp lỗi 403, nên video dài hay tạm dừng lâu vẫn xem tiếp được.
 * - Hình mờ email người học nằm trong cùng khung với video, kể cả khi xem toàn màn hình
 *   (toàn màn hình áp cho cả khung, không cho riêng thẻ video).
 * - Vị trí xem gửi về máy chủ mỗi 15 giây và khi bắt đầu phát, tạm dừng, tua (máy chủ ghi vào Valkey), trừ khi đang học thử.
 *   Máy chủ dựa vào các nhịp này để tính phần trăm đã thực sự xem; tua tới không được tính.
 * - Phụ đề WebVTT gắn bằng thẻ track (người học bật tắt trong nút CC của trình phát).
 */
export type Caption = { id: string; lang: string; label: string; isDefault: boolean; src: string };

export function VideoPlayer({ slug, lessonId, src, startAt, watermark, onTime, onEnded, onWatched, captions = [], seekRef, trackProgress = true }: {
  slug: string; lessonId: string; src: string; startAt: number; watermark: string; onTime: (s: number) => void;
  /** Phát hết video: nhận vị trí cuối (giây). */
  onEnded: (positionSec: number) => void;
  /** Phần trăm đã xem do máy chủ tính, sau mỗi nhịp. */
  onWatched?: (percent: number) => void;
  captions?: Caption[];
  /** Hàm tua tới một giây, dùng cho bản chép lời. */
  seekRef?: { current: ((sec: number) => void) | null };
  /** false khi học thử: không gửi vị trí xem về máy chủ. */
  trackProgress?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const token = useRef<string>('');
  const [wm, setWm] = useState({ top: '12%', left: '8%' });
  // native: toàn màn hình của trình duyệt; pseudo: phủ kín cửa sổ (iPhone, trình duyệt không cho toàn màn hình)
  const [mode, setMode] = useState<'none' | 'native' | 'pseudo'>('none');
  const full = mode !== 'none';
  const [err, setErr] = useState<string | null>(null);

  const refreshToken = async () => {
    const r = await api<{ t: string }>(`/learn/${slug}/lessons/${lessonId}/media-token`);
    token.current = r.t;
    return r.t;
  };

  // Nạp video và giữ chữ ký luôn còn hạn
  useEffect(() => {
    const v = ref.current!;
    token.current = new URL(src, window.location.href).searchParams.get('t') ?? '';
    setErr(null);
    let hls: any;
    let disposed = false;
    let retries = 0;
    const timer = setInterval(() => { void refreshToken().catch(() => {}); }, REFRESH_MS);

    const recover = async (resume: () => void) => {
      if (retries++ >= 3) { setErr('Không tải được video. Tải lại trang để thử lại.'); return; }
      try { await refreshToken(); } catch { setErr('Phiên học đã hết hạn hoặc bạn không còn quyền xem bài này. Tải lại trang để thử lại.'); return; }
      if (!disposed) resume();
    };

    (async () => {
      const Hls = (await import('hls.js')).default;
      if (disposed) return;
      if (Hls.isSupported()) {
        hls = new Hls({
          xhrSetup: (xhr: XMLHttpRequest, url: string) => {
            xhr.open('GET', withToken(url, token.current), true);
            xhr.withCredentials = true;
          },
        });
        hls.on(Hls.Events.ERROR, (_e: unknown, data: any) => {
          const code = data?.response?.code;
          if (data?.fatal && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            void recover(() => hls.startLoad(v.currentTime));
          } else if (data?.fatal && data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else if (code === 403) {
            void refreshToken().catch(() => {}); // lỗi chưa nghiêm trọng: hls.js tự thử lại với chữ ký mới
          }
        });
        hls.on(Hls.Events.FRAG_LOADED, () => { retries = 0; });
        hls.loadSource(withToken(src, token.current));
        hls.attachMedia(v);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari: trình phát sẵn có tự tải các đoạn; khi chữ ký hết hạn thì nạp lại nguồn và xem tiếp từ chỗ cũ
        v.src = withToken(src, token.current);
        v.addEventListener('error', () => {
          const at = v.currentTime;
          const playing = !v.paused;
          void recover(() => {
            v.src = withToken(src, token.current);
            v.addEventListener('loadedmetadata', () => { v.currentTime = at; if (playing) void v.play().catch(() => {}); }, { once: true });
          });
        });
      } else {
        setErr('Trình duyệt này không phát được video. Hãy dùng Chrome, Edge, Firefox hoặc Safari bản mới.');
      }
      v.addEventListener('loadedmetadata', () => { if (startAt > 3 && startAt < v.duration - 3) v.currentTime = startAt; }, { once: true });
    })();
    return () => { disposed = true; clearInterval(timer); hls?.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, startAt]);

  // Hình mờ đổi chỗ, nhịp tiến độ
  const onWatchedRef = useRef(onWatched);
  onWatchedRef.current = onWatched;
  useEffect(() => {
    const v = ref.current!;
    let lastSent = 0;
    const send = (force = false) => {
      if (!trackProgress || !v) return;
      const now = Date.now();
      if (!force && now - lastSent < 2000) return; // tua liên tục: không gửi dồn dập
      lastSent = now;
      void api<{ watchedPercent?: number }>(`/learn/${slug}/lessons/${lessonId}/heartbeat`, { body: { positionSec: Math.floor(v.currentTime) } })
        .then((r) => { if (typeof r?.watchedPercent === 'number') onWatchedRef.current?.(r.watchedPercent); }).catch(() => {});
    };
    const move = setInterval(() => setWm({ top: `${8 + Math.random() * 75}%`, left: `${5 + Math.random() * 60}%` }), 8000);
    const beat = setInterval(() => { if (!v.paused) send(true); }, 15000);
    const onPlay = () => send(true);
    const onPause = () => { if (!v.ended) send(true); };
    const onSeeked = () => send();
    v.addEventListener('playing', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', onSeeked);
    if (seekRef) seekRef.current = (sec: number) => { v.currentTime = sec; void v.play().catch(() => {}); };
    return () => {
      clearInterval(move); clearInterval(beat);
      v.removeEventListener('playing', onPlay); v.removeEventListener('pause', onPause); v.removeEventListener('seeked', onSeeked);
      if (seekRef) seekRef.current = null;
    };
  }, [slug, lessonId, trackProgress, seekRef]);

  // Không để riêng thẻ video vào toàn màn hình (hình mờ sẽ mất): chuyển sang toàn màn hình cả khung
  useEffect(() => {
    const v = ref.current!;
    const onChange = () => {
      const fe = document.fullscreenElement;
      if (fe === v) void document.exitFullscreen().then(() => wrap.current?.requestFullscreen()).catch(() => {});
      setMode((m) => (fe === wrap.current ? 'native' : m === 'native' ? 'none' : m));
    };
    // Safari trên iPhone chỉ cho toàn màn hình riêng thẻ video: thoát ra và phủ kín cửa sổ thay thế
    const onIosFull = () => { (v as any).webkitExitFullscreen?.(); setMode('pseudo'); };
    document.addEventListener('fullscreenchange', onChange);
    v.addEventListener('webkitbeginfullscreen', onIosFull);
    return () => { document.removeEventListener('fullscreenchange', onChange); v.removeEventListener('webkitbeginfullscreen', onIosFull); };
  }, []);

  useEffect(() => {
    if (mode !== 'pseudo') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMode('none'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  const toggleFull = async () => {
    const el = wrap.current!;
    if (mode === 'native') { await document.exitFullscreen().catch(() => {}); return; }
    if (mode === 'pseudo') { setMode('none'); return; }
    if (el.requestFullscreen) await el.requestFullscreen().catch(() => setMode('pseudo'));
    else setMode('pseudo');
  };

  return (
    <div ref={wrap} className={`vp${mode === 'pseudo' ? ' vp-pseudo-full' : ''}`} onDoubleClick={(e) => { e.preventDefault(); void toggleFull(); }}>
      <video
        ref={ref} controls playsInline disablePictureInPicture controlsList="nodownload nofullscreen noremoteplayback"
        onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)} onEnded={(e) => onEnded(Math.floor(e.currentTarget.currentTime))} onContextMenu={(e) => e.preventDefault()}
      >
        {captions.map((c) => <track key={c.id} kind="subtitles" src={c.src} srcLang={c.lang} label={c.label} default={c.isDefault} />)}
      </video>
      <span className="wm" style={wm} aria-hidden="true">{watermark}</span>
      <button type="button" className="vp-full" onClick={() => void toggleFull()} aria-label={full ? 'Thoát toàn màn hình' : 'Xem toàn màn hình'} title={full ? 'Thoát toàn màn hình' : 'Toàn màn hình'}>
        {full ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>
      {err && <div className="vp-err" role="alert">{err}</div>}
    </div>
  );
}
