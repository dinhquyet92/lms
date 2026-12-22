'use client';
import { UploadCloud } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui';

/** Tải video lên kèm thanh tiến độ (XHR để đọc được tiến độ gửi). */
export function Upload() {
  const router = useRouter();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [pct, setPct] = useState<number | null>(null);
  const fail = (x: XMLHttpRequest | Response, text?: string) => {
    setPct(null);
    try { toast.show(JSON.parse(text ?? '').message); } catch { toast.show(`Lỗi ${x.status}`); }
  };
  const done = () => { setPct(null); toast.show('Đã tải lên, đang chuyển mã'); router.refresh(); };
  const call = (path: string, body?: unknown) =>
    fetch(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lms-csrf': '1' }, body: body ? JSON.stringify(body) : undefined });

  /** Kho S3: lấy URL có chữ ký, trình duyệt gửi file thẳng lên kho, xong báo cho máy chủ. */
  const sendDirect = async (file: File) => {
    const start = await call('/admin/media/uploads', { filename: file.name, sizeBytes: file.size });
    if (!start.ok) return fail(start, await start.text());
    const up = await start.json();
    const x = new XMLHttpRequest();
    x.open('PUT', up.url);
    for (const [k, v] of Object.entries(up.headers as Record<string, string>)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && setPct(Math.round((e.loaded / e.total) * 100));
    x.onload = async () => {
      if (x.status >= 300) { setPct(null); return toast.show(`Kho file từ chối tệp (lỗi ${x.status})`); }
      const c = await call(`/admin/media/${up.id}/complete`);
      if (c.ok) done(); else fail(c, await c.text());
    };
    x.onerror = () => { setPct(null); toast.show('Mất kết nối tới kho file. Kiểm tra cấu hình CORS của kho nếu lỗi lặp lại.'); };
    x.send(file);
  };

  /** Kho trên đĩa: gửi file qua máy chủ API. */
  const sendViaApi = (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const x = new XMLHttpRequest();
    x.open('POST', '/api/admin/media');
    x.setRequestHeader('x-lms-csrf', '1');
    x.upload.onprogress = (e) => e.lengthComputable && setPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => (x.status < 300 ? done() : fail(x, x.responseText));
    x.onerror = () => { setPct(null); toast.show('Mất kết nối khi tải lên'); };
    x.send(fd);
  };

  const send = async (file: File) => {
    setPct(0);
    const mode = await fetch('/api/admin/media/upload-mode').then((r) => (r.ok ? r.json() : { direct: false, maxBytes: 4 * 1024 ** 3 }), () => ({ direct: false, maxBytes: 4 * 1024 ** 3 }));
    if (file.size > mode.maxBytes) { setPct(null); return toast.show(`Tệp lớn hơn giới hạn ${Math.round(mode.maxBytes / 1024 ** 3)} GB`); }
    if (mode.direct) await sendDirect(file).catch(() => { setPct(null); toast.show('Không tải lên được, thử lại'); });
    else sendViaApi(file);
  };
  return (
    <>
      <input ref={ref} type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mkv,.m4v" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ''; }} />
      <button className="btn" disabled={pct !== null} onClick={() => ref.current?.click()}><UploadCloud size={18} />{pct !== null ? `Đang tải lên ${pct}%` : 'Tải video lên'}</button>
      {toast.node}
    </>
  );
}

/** Tự làm mới khi còn video đang chuyển mã. */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => router.refresh(), 4000); return () => clearInterval(t); }, [router]);
  return <div className="notice notice-info" style={{ marginBottom: 16 }}>Có video đang chuyển mã. Trang tự cập nhật.</div>;
}
