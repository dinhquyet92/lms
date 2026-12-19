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
  const send = (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const x = new XMLHttpRequest();
    x.open('POST', '/api/admin/media');
    x.setRequestHeader('x-lms-csrf', '1');
    x.upload.onprogress = (e) => e.lengthComputable && setPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => {
      setPct(null);
      if (x.status < 300) { toast.show('Đã tải lên, đang chuyển mã'); router.refresh(); }
      else { try { toast.show(JSON.parse(x.responseText).message); } catch { toast.show(`Lỗi ${x.status}`); } }
    };
    x.onerror = () => { setPct(null); toast.show('Mất kết nối khi tải lên'); };
    x.send(fd);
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
