'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

export function ReplyBox({ id }: { id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!open) return <button className="btn btn-text btn-sm" style={{ marginTop: 10, paddingLeft: 0 }} onClick={() => setOpen(true)}>Trả lời</button>;
  const send = async () => {
    setBusy(true); setErr(null);
    try { await api(`/admin/discussions/${id}/reply`, { body: { body } }); setBody(''); setOpen(false); router.refresh(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div style={{ marginTop: 12 }}>
      {err && <div className="notice notice-bad" style={{ marginBottom: 8 }}>{err}</div>}
      <textarea className="input textarea" rows={3} autoFocus placeholder="Câu trả lời của giảng viên" value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="row" style={{ marginTop: 8 }}><button className="btn btn-sm" disabled={busy || body.trim().length < 2} onClick={send}>Gửi trả lời</button><button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Hủy</button></div>
    </div>
  );
}
