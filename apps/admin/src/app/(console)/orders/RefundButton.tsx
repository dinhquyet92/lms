'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Modal, useToast } from '@/components/ui';

export function RefundButton({ id, code, total }: { id: string; code: string; total: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api(`/admin/orders/${id}/refund`, { body: { reason } }); setOpen(false); toast.show('Đã ghi nhận hoàn tiền và thu hồi quyền học'); router.refresh(); }
    catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>Hoàn tiền</button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Hoàn tiền đơn ${code}`}
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn btn-danger" disabled={busy || reason.trim().length < 3} onClick={go}>Hoàn {total}</button></>}>
        <p className="small sub" style={{ marginBottom: 12 }}>Khách mất quyền học khóa này ngay. Hệ thống ghi một bút toán hoàn tiền; việc chuyển trả tiền thực hiện ở cổng VNPay hoặc ngân hàng.</p>
        <div className="field"><label className="label" htmlFor="rs">Lý do</label><input id="rs" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: khách mua nhầm khóa" /></div>
      </Modal>
      {toast.node}
    </>
  );
}
