'use client';
import { useEffect, useState } from 'react';
import { vnd } from '@lms/ui/format';
import { api } from '@/lib/api';

/**
 * CỔNG VNPAY GIẢ LẬP (chỉ khi VNPAY_MODE=mock). Không phải trang của VNPay.
 * Nhận đúng URL thanh toán có chữ ký; khi bấm Thanh toán, máy chủ gọi IPN với tham số ký HMAC-SHA512 rồi chuyển về Return URL.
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
  return (
    <div style={{ minHeight: '100vh', background: '#eef2f6', padding: '40px 16px' }}>
      <div style={{ maxWidth: 480, margin: '0 auto' }}>
        <div className="notice notice-warn" style={{ marginBottom: 16 }}>Cổng thanh toán giả lập của bản demo, không phải trang của VNPay. Không có tiền thật nào được trừ.</div>
        <div className="card" style={{ overflow: 'hidden' }}>
          <div style={{ background: '#005baa', color: '#fff', padding: '16px 20px', display: 'flex', justifyContent: 'space-between' }}><b style={{ fontSize: 18, letterSpacing: '.04em' }}>VNPAY</b><span className="small">Giả lập</span></div>
          <div className="card-body">
            {err && <div className="notice notice-bad">{err}</div>}
            {info && (
              <>
                {!info.valid && <div className="notice notice-bad" style={{ marginBottom: 12 }}>Chữ ký yêu cầu thanh toán không hợp lệ</div>}
                <dl className="kv">
                  <dt>Đơn vị</dt><dd>{info.tmnCode}</dd>
                  <dt>Mã giao dịch</dt><dd>{info.txnRef}</dd>
                  <dt>Nội dung</dt><dd>{info.orderInfo}</dd>
                </dl>
                <div style={{ fontSize: 28, fontWeight: 700, margin: '18px 0' }}>{vnd(info.amountVnd)}</div>
                <div className="row">
                  <button className="btn btn-lg grow" style={{ background: '#005baa' }} disabled={busy || !info.valid} onClick={() => go('success')}>Thanh toán</button>
                  <button className="btn btn-lg btn-ghost" disabled={busy} onClick={() => go('cancel')}>Hủy</button>
                </div>
                <p className="tiny muted" style={{ marginTop: 14 }}>Khi có mã TMN sandbox thật, đặt VNPAY_MODE=sandbox để chuyển sang sandbox.vnpayment.vn.</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
