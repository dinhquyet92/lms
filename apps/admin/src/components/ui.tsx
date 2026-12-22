'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/** Thông báo ngắn ở cuối màn hình. */
export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3500); return () => clearTimeout(t); }, [msg]);
  return { show: setMsg, node: msg ? <div className="toast" role="status">{msg}</div> : null };
}

/** Nút gọi API rồi làm mới dữ liệu trang. */
export function ActionButton({ path, method = 'POST', body, label, className = 'btn btn-secondary btn-sm', confirmText, done }: {
  path: string; method?: string; body?: unknown; label: React.ReactNode; className?: string; confirmText?: string; done?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try { await api(path, { method, body: body ?? {} }); toast.show(done ?? 'Đã lưu'); router.refresh(); }
    catch (e: any) { toast.show(e.message); }
    finally { setBusy(false); }
  };
  return <><button className={className} disabled={busy} onClick={run}>{busy ? <span className="spinner" /> : label}</button>{toast.node}</>;
}

/** Hộp thoại dùng thẻ dialog gốc của trình duyệt. */
export function Modal({ open, onClose, title, children, foot }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; foot?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  // Hộp thoại hay nằm trong ô bảng căn phải, không xuống dòng: đặt lại để chữ không bị cắt
  return (
    <dialog ref={ref} className="modal" onClose={onClose} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
      <div className="modal-head"><h3>{title}</h3></div>
      <div className="modal-body">{children}</div>
      {foot && <div className="modal-foot">{foot}</div>}
    </dialog>
  );
}

export function Tag({ tone, children }: { tone?: string; children: React.ReactNode }) {
  return <span className={`tag${tone ? ` tag-${tone}` : ''}`}>{children}</span>;
}
