'use client';
import { Pencil, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Modal } from '@/components/ui';

const day = (s?: string | null) => (s ? new Date(new Date(s).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : '');
/** Ngày theo giờ Việt Nam: bắt đầu từ 0 giờ, hết hạn đến hết 23:59:59 của ngày chọn */
const toIso = (d: string, end: boolean) => (d ? new Date(`${d}T${end ? '23:59:59' : '00:00:00'}+07:00`).toISOString() : null);

export function CouponEditor({ courses, coupon }: { courses: { slug: string; title: string }[]; coupon?: any }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const init = () => ({
    code: coupon?.code ?? '', kind: coupon?.amountOffVnd ? 'amount' : 'percent',
    percentOff: String(coupon?.percentOff || 10), amountOffVnd: coupon?.amountOffVnd ? String(coupon.amountOffVnd) : '100000',
    minOrderVnd: String(coupon?.minOrderVnd ?? 0), courseSlugs: (coupon?.courses ?? []).map((c: any) => c.slug) as string[],
    maxRedemptions: coupon?.maxRedemptions != null ? String(coupon.maxRedemptions) : '', maxPerUser: String(coupon?.maxPerUser ?? 1),
    startsAt: day(coupon?.startsAt), expiresAt: day(coupon?.expiresAt), active: coupon?.active ?? true, note: coupon?.note ?? '',
  });
  const [f, setF] = useState(init);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const digits = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '') });
  const save = async () => {
    setBusy(true); setErr(null);
    const body: any = {
      percentOff: f.kind === 'percent' ? Number(f.percentOff) : 0, amountOffVnd: f.kind === 'amount' ? Number(f.amountOffVnd) : null,
      minOrderVnd: Number(f.minOrderVnd || 0), courseSlugs: f.courseSlugs, maxRedemptions: f.maxRedemptions ? Number(f.maxRedemptions) : null,
      maxPerUser: Number(f.maxPerUser || 1), startsAt: toIso(f.startsAt, false), expiresAt: toIso(f.expiresAt, true), active: f.active, note: f.note,
    };
    try {
      if (coupon) await api(`/admin/coupons/${coupon.id}`, { method: 'PATCH', body });
      else await api('/admin/coupons', { body: { ...body, code: f.code } });
      setOpen(false); router.refresh();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <>
      {coupon
        ? <button className="btn btn-secondary btn-sm" onClick={() => { setF(init()); setOpen(true); }}><Pencil size={14} />Sửa</button>
        : <button className="btn" onClick={() => { setF(init()); setOpen(true); }}><Plus size={18} />Tạo mã</button>}
      <Modal open={open} onClose={() => setOpen(false)} title={coupon ? `Sửa mã ${coupon.code}` : 'Tạo mã giảm giá'}
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn" disabled={busy} onClick={save}>{coupon ? 'Lưu' : 'Tạo mã'}</button></>}>
        {err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}
        {!coupon && <div className="field"><label className="label" htmlFor="cc">Mã</label><input id="cc" className="input mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} placeholder="TET2027" maxLength={20} /><div className="hint">3 đến 20 chữ in hoa không dấu hoặc số. Không đổi được sau khi tạo.</div></div>}
        <div className="field"><span className="label">Kiểu giảm</span>
          <div className="row">
            <label className="check"><input type="radio" name="kind" checked={f.kind === 'percent'} onChange={() => setF({ ...f, kind: 'percent' })} /><span>Phần trăm</span></label>
            <label className="check"><input type="radio" name="kind" checked={f.kind === 'amount'} onChange={() => setF({ ...f, kind: 'amount' })} /><span>Số tiền cố định</span></label>
          </div></div>
        <div className="row">
          {f.kind === 'percent'
            ? <div className="field grow"><label className="label" htmlFor="pc">Giảm (%)</label><input id="pc" className="input num" inputMode="numeric" value={f.percentOff} onChange={digits('percentOff')} /></div>
            : <div className="field grow"><label className="label" htmlFor="am">Giảm (đồng)</label><input id="am" className="input num" inputMode="numeric" value={f.amountOffVnd} onChange={digits('amountOffVnd')} /></div>}
          <div className="field grow"><label className="label" htmlFor="mo">Đơn tối thiểu (đồng)</label><input id="mo" className="input num" inputMode="numeric" value={f.minOrderVnd} onChange={digits('minOrderVnd')} /></div>
        </div>
        <div className="row">
          <div className="field grow"><label className="label" htmlFor="mr">Tổng số lượt</label><input id="mr" className="input num" inputMode="numeric" value={f.maxRedemptions} onChange={digits('maxRedemptions')} placeholder="Không giới hạn" /></div>
          <div className="field grow"><label className="label" htmlFor="mu">Lượt mỗi người</label><input id="mu" className="input num" inputMode="numeric" value={f.maxPerUser} onChange={digits('maxPerUser')} /></div>
        </div>
        <div className="row">
          <div className="field grow"><label className="label" htmlFor="sa">Bắt đầu</label><input id="sa" className="input" type="date" value={f.startsAt} onChange={set('startsAt')} /></div>
          <div className="field grow"><label className="label" htmlFor="ea">Hết hạn (hết ngày)</label><input id="ea" className="input" type="date" value={f.expiresAt} onChange={set('expiresAt')} /></div>
        </div>
        <div className="field"><span className="label">Chỉ áp dụng cho các khóa (để trống: mọi khóa bán lẻ)</span>
          <div className="stack" style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 6, padding: 10 }}>
            {courses.map((c) => (
              <label key={c.slug} className="check"><input type="checkbox" checked={f.courseSlugs.includes(c.slug)} onChange={(e) => setF({ ...f, courseSlugs: e.target.checked ? [...f.courseSlugs, c.slug] : f.courseSlugs.filter((x) => x !== c.slug) })} /><span>{c.title}</span></label>
            ))}
          </div></div>
        <div className="field"><label className="label" htmlFor="nt">Ghi chú nội bộ</label><input id="nt" className="input" value={f.note} onChange={set('note')} placeholder="Chương trình, kênh phát mã..." /></div>
        <label className="check"><input type="checkbox" checked={f.active} onChange={set('active')} /><span>Đang dùng (bỏ chọn để tắt mã ngay)</span></label>
      </Modal>
    </>
  );
}
