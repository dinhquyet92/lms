'use client';
import { useEffect, useState } from 'react';
import { api, vnd } from '@/lib/api';
import { ErrorBox, Loading } from '@/components/ui';

/**
 * CỔNG VNPAY GIẢ LẬP (chỉ khi VNPAY_MODE=mock).
 * Nhận đúng URL thanh toán có chữ ký như VNPay thật; khi bấm Thanh toán, máy chủ
 * gọi IPN với tham số ký HMAC-SHA512, rồi chuyển về Return URL như VNPay.
 */
export default function MockVnpay() {
  const [qs, setQs] = useState('');
  const [info, setInfo] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const s = window.location.search.slice(1);
    setQs(s);
    api(`/payments/vnpay/mock?${s}`).then(setInfo).catch((e) => setErr(e.message));
  }, []);
  const go = async (result: 'success' | 'cancel') => {
    setBusy(true);
    try { const r = await api<{ redirect: string }>('/payments/vnpay/mock', { body: { query: qs, result } }); window.location.href = r.redirect; }
    catch (e: any) { setErr(e.message); setBusy(false); }
  };
  if (err) return <ErrorBox error={err} />;
  if (!info) return <Loading />;
  return (
    <div className="vnpay">
      <div className="vnpay-h"><b>VNPAY</b><span className="small">Cổng giả lập cho demo</span></div>
      <div className="vnpay-b">
        {!info.valid && <div className="alert err">Chữ ký yêu cầu không hợp lệ</div>}
        <dl className="kv">
          <dt>Nhà cung cấp</dt><dd>{info.tmnCode}</dd>
          <dt>Mã giao dịch</dt><dd>{info.txnRef}</dd>
          <dt>Nội dung</dt><dd>{info.orderInfo}</dd>
          <dt>Số tiền</dt><dd style={{ fontSize: 20 }}>{vnd(info.amountVnd)}</dd>
        </dl>
        <div className="card" style={{ margin: '18px 0', background: '#f6f9fd' }}>
          <div className="small"><b>Thẻ ATM nội địa (thẻ thử)</b><br />Ngân hàng NCB · chủ thẻ NGUYEN VAN A (không cần nhập gì trong bản giả lập)</div>
        </div>
        <div className="row">
          <button className="btn lg" style={{ background: '#005baa', borderColor: '#005baa', flex: 1 }} disabled={busy || !info.valid} onClick={() => go('success')}>Thanh toán</button>
          <button className="btn gray lg" disabled={busy} onClick={() => go('cancel')}>Hủy giao dịch</button>
        </div>
        <p className="hint" style={{ marginTop: 12 }}>Đây không phải trang của VNPay. Khi có mã TMN sandbox thật, đặt VNPAY_MODE=sandbox để chuyển sang sandbox.vnpayment.vn.</p>
      </div>
    </div>
  );
}
