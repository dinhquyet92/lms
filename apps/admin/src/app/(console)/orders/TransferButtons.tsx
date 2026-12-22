'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Modal, useToast } from '@/components/ui';

const vnd = (n: number | string) => `${Number(n).toLocaleString('vi-VN')} đ`;

/**
 * Xác nhận chuyển khoản hai bước: người thứ nhất nhập số tiền và mã giao dịch trên sao kê,
 * một người khác (kế toán hoặc quản trị) duyệt thì khóa học mới mở cho khách.
 */
export function TransferButtons({ o, meId }: { o: { id: string; code: string; totalVnd: string; userId: string; transfer: null | { amountVnd: string; ref: string; claimedById: string } }; meId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<'claim' | 'reject' | null>(null);
  const [f, setF] = useState({ amount: '', ref: '', note: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const run = async (path: string, body: unknown, ok: (r: any) => string) => {
    setBusy(true);
    try { const r = await api(path, { body }); setOpen(null); toast.show(ok(r)); router.refresh(); }
    catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  if (o.userId === meId) return <span className="tiny muted">Đơn của bạn: người khác xác nhận</span>;
  const t = o.transfer;
  return (
    <>
      {!t && <button className="btn btn-ok btn-sm" onClick={() => setOpen('claim')}>Ghi nhận tiền về</button>}
      {t && (
        <span className="stack" style={{ gap: 4, alignItems: 'flex-end' }}>
          <span className="tiny muted">Đã ghi nhận {vnd(t.amountVnd)}, mã {t.ref}</span>
          <span className="row" style={{ gap: 6 }}>
            {t.claimedById === meId
              ? <span className="tiny muted">Chờ người khác duyệt</span>
              : <button className="btn btn-ok btn-sm" disabled={busy} onClick={() => { if (confirm(`Duyệt khoản ${vnd(t.amountVnd)} (mã ${t.ref}) cho đơn ${o.code}? Khách được mở khóa học ngay.`)) void run(`/admin/orders/${o.id}/approve-transfer`, {}, () => 'Đã duyệt, khóa học đã mở cho khách'); }}>Duyệt</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen('reject')}>Bỏ ghi nhận</button>
          </span>
        </span>
      )}
      <Modal open={open === 'claim'} onClose={() => setOpen(null)} title={`Ghi nhận tiền về cho đơn ${o.code}`}
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(null)}>Hủy</button>
          <button className="btn btn-ok" disabled={busy || !f.amount || f.ref.trim().length < 4}
            onClick={() => void run(`/admin/orders/${o.id}/confirm-transfer`, { amountVnd: Number(f.amount.replace(/\D/g, '')), bankRef: f.ref.trim(), note: f.note },
              (r) => (r.status === 'PAID' ? 'Đã xác nhận, khóa học đã mở cho khách' : 'Đã ghi nhận. Cần một người khác bấm Duyệt để mở khóa học'))}>Ghi nhận</button></>}>
        <p className="small sub" style={{ marginBottom: 12 }}>Nhập đúng như sao kê ngân hàng. Số tiền phải bằng {vnd(o.totalVnd)}. Một mã giao dịch chỉ dùng cho một đơn.</p>
        <div className="field"><label className="label" htmlFor="am">Số tiền ngân hàng báo đã nhận (đồng)</label><input id="am" className="input num" inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder={String(o.totalVnd)} /></div>
        <div className="field"><label className="label" htmlFor="bref">Mã giao dịch trên sao kê</label><input id="bref" className="input" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} placeholder="Ví dụ: FT26356123456789" /></div>
        <div className="field"><label className="label" htmlFor="bnote">Ghi chú (không bắt buộc)</label><input id="bnote" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
      </Modal>
      <Modal open={open === 'reject'} onClose={() => setOpen(null)} title={`Bỏ ghi nhận đơn ${o.code}`}
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(null)}>Đóng</button><button className="btn btn-danger" disabled={busy || f.reason.trim().length < 3} onClick={() => void run(`/admin/orders/${o.id}/reject-transfer`, { reason: f.reason }, () => 'Đã bỏ ghi nhận, có thể ghi nhận lại')}>Bỏ ghi nhận</button></>}>
        <div className="field"><label className="label" htmlFor="rjr">Lý do</label><input id="rjr" className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Ví dụ: nhập nhầm mã giao dịch" /></div>
      </Modal>
      {toast.node}
    </>
  );
}
