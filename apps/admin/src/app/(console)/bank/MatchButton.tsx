'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Modal, useToast } from '@/components/ui';

export function MatchButton({ id, amount }: { id: string; amount: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await api(`/admin/bank-transactions/${id}/match`, { body: { orderCode: code } }); setOpen(false); toast.show('Đã ghi nhận, chờ người thứ hai duyệt ở mục Đơn hàng'); router.refresh(); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <>
      <button className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>Gắn vào đơn</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Gắn giao dịch vào đơn"
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn" disabled={busy || !code} onClick={go}>Ghi nhận</button></>}>
        {err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}
        <p className="small sub">Số tiền {amount} phải đúng bằng số tiền đơn. Sau khi gắn, một kế toán khác hoặc quản trị duyệt ở mục Đơn hàng thì khóa học mới mở.</p>
        <div className="field" style={{ marginTop: 12 }}><label className="label" htmlFor="oc">Mã đơn</label><input id="oc" className="input mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().trim())} placeholder="LMS..." /></div>
      </Modal>
      {toast.node}
    </>
  );
}
