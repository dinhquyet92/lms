'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Landmark, Lock, ReceiptText, TicketPercent } from 'lucide-react';
import { CourseArt } from '@lms/ui/art';
import { vnd } from '@lms/ui/format';
import { api } from '@/lib/api';
import { categoryIcon } from './categoryIcon';

export type Selection = { courseSlug: string } | { courseSlugs: string[] } | { bundleSlug: string };
interface Quote {
  title: string; subtotalVnd: number; discountVnd: number; totalVnd: number; listTotalVnd?: number;
  items?: { title: string; listPriceVnd: number; priceVnd: number; discountVnd: number; netVnd: number }[];
  coupon: null | { code: string; percentOff: number; amountOffVnd?: number | null }; bundle?: { slug: string; title: string } | null;
}

/**
 * Trang thanh toán dùng chung cho một khóa, giỏ hàng nhiều khóa và combo. Số tiền luôn lấy từ máy chủ (/orders/quote),
 * nên giỏ, trang này và đơn hàng tính giống nhau.
 */
export function CheckoutForm({ selection, course, email, demo = false, back }: { selection: Selection; course?: any; email: string; demo?: boolean; back?: { href: string; label: string } }) {
  const router = useRouter();
  const [method, setMethod] = useState<'VNPAY' | 'BANK_TRANSFER'>('VNPAY');
  const [code, setCode] = useState('');
  const [q, setQ] = useState<Quote | null>(course ? { title: course.title, subtotalVnd: course.priceVnd, discountVnd: 0, totalVnd: course.priceVnd, coupon: null } : null);
  useEffect(() => { api<Quote>('/orders/quote', { body: selection }).then(setQ).catch((e) => setErr(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [invoice, setInvoice] = useState(false);
  const [buyer, setBuyer] = useState({ buyerCompany: '', buyerTaxCode: '' });
  const [err, setErr] = useState<string | null>(null);
  const [couponErr, setCouponErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    setCouponErr(null);
    try { setQ(await api('/orders/quote', { body: { ...selection, couponCode: code } })); }
    catch (e: any) { setCouponErr(e.message); }
  };
  const pay = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ code: string; payUrl: string | null }>('/orders', {
        body: { ...selection, method, couponCode: q?.coupon?.code, ...(invoice ? buyer : {}) },
      });
      if (r.payUrl) window.location.href = r.payUrl; else router.push(`/orders/${r.code}`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  if (!q) return <div className="container-sm" style={{ padding: 48 }}>{err ? <div className="notice notice-bad">{err}</div> : <span className="spinner" />}</div>;
  const free = q.totalVnd === 0;
  const lines = q.items ?? [];
  const off = q.coupon ? (q.coupon.amountOffVnd ? `−${vnd(q.coupon.amountOffVnd)}` : `−${q.coupon.percentOff}%`) : '';
  return (
    <div className="container-sm">
      <div className="checkout">
        <div>
          <h1 style={{ fontSize: 28 }}>Thanh toán</h1>
          <p className="muted" style={{ marginTop: 4 }}>Hóa đơn và biên nhận gửi tới {email}</p>
          {err && <div className="notice notice-bad" style={{ marginTop: 20 }}>{err}</div>}
          <h3 style={{ margin: '28px 0 12px' }}>Cách thanh toán</h3>
          {free ? <div className="notice notice-ok">Mã ưu đãi trả toàn bộ học phí, bạn không cần thanh toán.</div> : (
            <>
              <label className={`pay-opt ${method === 'VNPAY' ? 'on' : ''}`}>
                <input type="radio" name="m" checked={method === 'VNPAY'} onChange={() => setMethod('VNPAY')} />
                <span className="pay-logo" style={{ background: '#e8f1ff', color: '#005baa' }}>VNPAY</span>
                <span className="grow"><span className="strong">VNPay</span><br /><span className="small muted">Thẻ ATM, thẻ quốc tế, quét QR bằng ứng dụng ngân hàng. Vào học ngay khi thanh toán xong.</span></span>
              </label>
              <label className={`pay-opt ${method === 'BANK_TRANSFER' ? 'on' : ''}`}>
                <input type="radio" name="m" checked={method === 'BANK_TRANSFER'} onChange={() => setMethod('BANK_TRANSFER')} />
                <span className="pay-logo" style={{ background: 'var(--bg-soft)' }}><Landmark size={20} /></span>
                <span className="grow"><span className="strong">Chuyển khoản ngân hàng</span><br /><span className="small muted">Quét mã VietQR có sẵn số tiền và nội dung. Kế toán xác nhận trong giờ làm việc.</span></span>
              </label>
            </>
          )}
          <div style={{ marginTop: 28 }}>
            <label className="check"><input type="checkbox" checked={invoice} onChange={(e) => setInvoice(e.target.checked)} /><span><span className="strong">Xuất hóa đơn cho công ty</span><br /><span className="small muted">Hóa đơn điện tử ghi tên và mã số thuế của công ty</span></span></label>
            {invoice && (
              <div className="card card-pad" style={{ marginTop: 12 }}>
                <div className="field"><label className="label" htmlFor="co">Tên công ty</label><input id="co" className="input" value={buyer.buyerCompany} onChange={(e) => setBuyer({ ...buyer, buyerCompany: e.target.value })} /></div>
                <div className="field" style={{ marginBottom: 0 }}><label className="label" htmlFor="tax">Mã số thuế</label><input id="tax" className="input" inputMode="numeric" value={buyer.buyerTaxCode} onChange={(e) => setBuyer({ ...buyer, buyerTaxCode: e.target.value.trim() })} /></div>
              </div>
            )}
          </div>
        </div>
        <aside className="card card-pad" style={{ position: 'sticky', top: 88 }}>
          <h3>Tóm tắt đơn hàng</h3>
          {course && 'courseSlug' in selection ? (
            <div className="row" style={{ margin: '16px 0', flexWrap: 'nowrap' }}>
              <div style={{ width: 96, borderRadius: 6, overflow: 'hidden', flex: 'none' }}><CourseArt slug={course.slug} color={course.coverColor} icon={categoryIcon(course.category)} /></div>
              <div className="grow"><div className="strong small clamp2">{course.title}</div><div className="tiny muted">{course.instructor}</div></div>
            </div>
          ) : (
            <div style={{ margin: '16px 0' }}>
              {q.bundle && <div className="strong small" style={{ marginBottom: 6 }}>{q.bundle.title}</div>}
              {lines.map((l) => (
                <div className="summary-row" key={l.title}><span className="small clamp2">{l.title}</span><span className="num small">{q.bundle ? <s className="muted">{vnd(l.listPriceVnd)}</s> : vnd(l.priceVnd)}</span></div>
              ))}
            </div>
          )}
          {q.bundle && q.listTotalVnd != null && q.listTotalVnd > q.subtotalVnd && <div className="summary-row" style={{ color: 'var(--ok)' }}><span>Giá combo (tiết kiệm {vnd(q.listTotalVnd - q.subtotalVnd)})</span><span className="num">{vnd(q.subtotalVnd)}</span></div>}
          {!q.bundle && <div className="summary-row"><span className="sub">Học phí</span><span className="num">{vnd(q.subtotalVnd)}</span></div>}
          {q.discountVnd > 0 && <div className="summary-row" style={{ color: 'var(--ok)' }}><span>Ưu đãi {q.coupon?.code}{q.coupon?.amountOffVnd ? '' : ` (${off})`}</span><span className="num">−{vnd(q.discountVnd)}</span></div>}
          <div className="summary-total"><span>Tổng cộng</span><span className="num">{vnd(q.totalVnd)}</span></div>
          <div style={{ margin: '20px 0 6px' }}>
            <label className="label small" htmlFor="cp"><TicketPercent size={14} style={{ display: 'inline', verticalAlign: -2 }} /> Mã ưu đãi</label>
            <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
              <input id="cp" className="input input-sm" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Nhập mã" />
              <button className="btn btn-ghost btn-sm" style={{ height: 36 }} onClick={apply} disabled={!code}>Áp dụng</button>
            </div>
            {couponErr && <div className="hint" style={{ color: 'var(--bad)' }}>{couponErr}</div>}
            {/* Mã thử chỉ có trong dữ liệu mẫu, chỉ hiện khi DEMO_MODE=on */}
            {demo && <div className="hint">Mã thử: GIAM20 giảm 20%, TANG100 tặng 100%, BOT100K giảm 100.000 đ cho đơn từ 500.000 đ</div>}
          </div>
          <button className="btn btn-lg btn-block" style={{ marginTop: 16 }} disabled={busy} onClick={pay}>
            {busy ? <span className="spinner" /> : free ? 'Nhận khóa học' : method === 'VNPAY' ? `Thanh toán ${vnd(q.totalVnd)}` : 'Tạo đơn chuyển khoản'}
          </button>
          <p className="tiny muted" style={{ marginTop: 12, display: 'flex', gap: 6 }}><Lock size={14} style={{ flex: 'none' }} />Bạn được chuyển sang cổng VNPay để nhập thông tin thẻ. Học Viện LMS không lưu số thẻ.</p>
          <p className="tiny muted" style={{ marginTop: 8, display: 'flex', gap: 6 }}><ReceiptText size={14} style={{ flex: 'none' }} />Hóa đơn điện tử gửi qua email sau khi thanh toán.</p>
          <p className="tiny" style={{ marginTop: 8 }}><Link href={back?.href ?? (course ? `/courses/${course.slug}` : '/cart')}>{back?.label ?? (course ? 'Quay lại khóa học' : 'Quay lại giỏ hàng')}</Link></p>
        </aside>
      </div>
    </div>
  );
}
