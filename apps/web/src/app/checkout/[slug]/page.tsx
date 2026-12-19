'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, vnd } from '@/lib/api';
import { useMe } from '@/lib/me';
import { ErrorBox, Loading } from '@/components/ui';

export default function Checkout() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { me, loaded } = useMe();
  const [q, setQ] = useState<any>(null);
  const [coupon, setCoupon] = useState('');
  const [applied, setApplied] = useState<string | undefined>();
  const [method, setMethod] = useState<'VNPAY' | 'BANK_TRANSFER'>('VNPAY');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loaded && !me) router.replace(`/login?next=/checkout/${slug}`);
  }, [loaded, me, router, slug]);
  useEffect(() => { api('/orders/quote', { body: { courseSlug: slug } }).then(setQ).catch((e) => setErr(e.message)); }, [slug]);

  const apply = async () => {
    setErr(null);
    try { const r = await api('/orders/quote', { body: { courseSlug: slug, couponCode: coupon } }); setQ(r); setApplied(coupon); }
    catch (e: any) { setErr(e.message); }
  };
  const pay = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ code: string; payUrl: string | null }>('/orders', { body: { courseSlug: slug, method, couponCode: applied } });
      if (r.payUrl) window.location.href = r.payUrl; else router.push(`/orders/${r.code}`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  if (!q) return err ? <ErrorBox error={err} /> : <Loading />;
  const free = q.totalVnd === 0;
  return (
    <div className="two">
      <div className="card">
        <h1>Thanh toán</h1>
        <p className="sub">{q.title}</p>
        <ErrorBox error={err} />
        <h3 style={{ marginTop: 18 }}>Cách thanh toán</h3>
        {free ? <div className="alert ok">Mã giảm giá trả toàn bộ, bạn không cần thanh toán.</div> : (
          <div className="stack">
            {([['VNPAY', 'VNPay', 'Thẻ ATM, thẻ quốc tế, QR ngân hàng. Xác nhận tự động.'],
              ['BANK_TRANSFER', 'Chuyển khoản ngân hàng', 'Chuyển khoản với nội dung là mã đơn. Kế toán xác nhận rồi bạn vào học.']] as const).map(([v, t, d]) => (
              <label key={v} className="card" style={{ display: 'flex', gap: 12, cursor: 'pointer', fontWeight: 400, borderColor: method === v ? 'var(--brand)' : undefined }}>
                <input type="radio" style={{ width: 'auto' }} checked={method === v} onChange={() => setMethod(v)} />
                <span><b>{t}</b><br /><span className="muted small">{d}</span></span>
              </label>
            ))}
          </div>
        )}
      </div>
      <aside className="card">
        <h3>Đơn hàng</h3>
        <dl className="kv">
          <dt>Giá</dt><dd className="num">{vnd(q.subtotalVnd)}</dd>
          {q.discountVnd > 0 && <><dt>Giảm ({q.coupon?.code})</dt><dd className="num" style={{ color: 'var(--ok)' }}>−{vnd(q.discountVnd)}</dd></>}
          <dt>Tổng cộng</dt><dd className="num price">{vnd(q.totalVnd)}</dd>
        </dl>
        <div className="row" style={{ margin: '16px 0', flexWrap: 'nowrap' }}>
          <input placeholder="Mã giảm giá" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} />
          <button className="btn gray" onClick={apply} disabled={!coupon}>Áp dụng</button>
        </div>
        <div className="hint" style={{ marginBottom: 12 }}>Mã thử: GIAM20 (giảm 20%), TANG100 (tặng 100%)</div>
        <button className="btn lg block" disabled={busy} onClick={pay}>
          {free ? 'Nhận khóa học' : method === 'VNPAY' ? 'Thanh toán qua VNPay' : 'Tạo đơn chuyển khoản'}
        </button>
      </aside>
    </div>
  );
}
