'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, Clock } from 'lucide-react';
import { dateTime, METHOD_LABEL, ORDER_STATUS, vnd } from '@lms/ui/format';
import { api } from '@/lib/api';

export function OrderStatus({ initial }: { initial: any }) {
  const [o, setO] = useState(initial);
  useEffect(() => {
    const waiting = (x: any) => (x.status === 'PENDING') || (x.status === 'PAID' && !x.accessGranted);
    if (!waiting(o)) return;
    const t = setTimeout(async () => setO(await api(`/orders/${o.code}`)), o.method === 'BANK_TRANSFER' ? 5000 : 1500);
    return () => clearTimeout(t);
  }, [o]);
  const paid = o.status === 'PAID';
  const st = ORDER_STATUS[o.status];
  return (
    <div className="container-sm" style={{ padding: '40px 24px 64px', maxWidth: 760 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        {paid ? <CircleCheck size={36} color="var(--ok)" /> : o.status === 'PENDING' ? <Clock size={36} color="var(--warn)" /> : <CircleAlert size={36} color="var(--bad)" />}
        <h1 style={{ fontSize: 28 }}>
          {paid ? 'Thanh toán thành công' : o.status === 'PENDING' ? (o.method === 'BANK_TRANSFER' ? 'Chờ bạn chuyển khoản' : 'Đang xác nhận với VNPay') : o.status === 'REFUNDED' ? 'Đơn đã được hoàn tiền' : 'Đơn chưa được thanh toán'}
        </h1>
      </div>
      <p className="sub">
        {paid ? (o.accessGranted ? 'Khóa học đã có trong Học của tôi. Biên nhận đã gửi qua email.' : 'Đang mở khóa học cho bạn, chỉ vài giây.')
          : o.status === 'PENDING' ? (o.method === 'BANK_TRANSFER' ? 'Kế toán xác nhận đã nhận tiền thì khóa học tự mở và bạn nhận email.' : 'Trang tự cập nhật khi VNPay báo kết quả.')
          : o.status === 'CANCELLED' ? 'Giao dịch đã hủy hoặc không thành công. Bạn chưa bị trừ tiền cho đơn này.'
          : o.status === 'EXPIRED' ? 'Đơn đã quá thời hạn thanh toán. Bạn có thể tạo đơn mới.' : o.refundReason}
      </p>
      <div className="steps">
        <div className="s done"><i />Tạo đơn</div>
        <div className={`s ${paid || o.status === 'REFUNDED' ? 'done' : ''}`}><i />Thanh toán</div>
        <div className={`s ${o.accessGranted ? 'done' : ''}`}><i />Mở khóa học</div>
      </div>
      {o.bank && o.status === 'PENDING' && (
        <div className="card card-pad" style={{ marginBottom: 20 }}>
          <h3 style={{ marginBottom: 16 }}>Quét mã để chuyển khoản</h3>
          <div className="qr-box">
            {o.bank.qrDataUrl ? <img src={o.bank.qrDataUrl} alt="Mã VietQR chuyển khoản" /> : <div className="empty">Chưa cấu hình tài khoản nhận</div>}
            <dl className="kv">
              <dt>Ngân hàng</dt><dd>{o.bank.bankName}</dd>
              <dt>Số tài khoản</dt><dd className="num">{o.bank.accountNo}</dd>
              <dt>Chủ tài khoản</dt><dd>{o.bank.accountName}</dd>
              <dt>Số tiền</dt><dd className="num">{vnd(o.bank.amountVnd)}</dd>
              <dt>Nội dung</dt><dd><code style={{ fontSize: 16, fontWeight: 700 }}>{o.bank.content}</code></dd>
              {o.expiresAt && <><dt>Giữ đơn đến</dt><dd>{dateTime(o.expiresAt)}</dd></>}
            </dl>
          </div>
          {o.bank.sample && <div className="notice notice-warn" style={{ marginTop: 16 }}>Bản demo dùng tài khoản mẫu. Đừng chuyển tiền thật vào tài khoản này.</div>}
        </div>
      )}
      <div className="card">
        <div className="card-head"><span className="strong">Đơn {o.code}</span><span className={`tag tag-${st[1]}`}>{st[0]}</span></div>
        <div className="card-body">
          <dl className="kv">
            <dt>Khóa học</dt><dd>{o.items.map((i: any) => i.title).join(', ')}</dd>
            <dt>Cách thanh toán</dt><dd>{METHOD_LABEL[o.method]}</dd>
            {o.discountVnd > 0 && <><dt>Ưu đãi</dt><dd>−{vnd(o.discountVnd)} ({o.couponCode})</dd></>}
            <dt>Số tiền</dt><dd className="num">{vnd(o.totalVnd)}</dd>
            <dt>Tạo lúc</dt><dd>{dateTime(o.createdAt)}</dd>
            {o.paidAt && <><dt>Thanh toán lúc</dt><dd>{dateTime(o.paidAt)}</dd></>}
            {o.invoice && <><dt>Hóa đơn điện tử</dt><dd>{o.invoice.status === 'ISSUED' ? `Số ${o.invoice.number}, mã tra cứu ${o.invoice.lookupCode}` : 'Đang xuất'}</dd></>}
          </dl>
        </div>
      </div>
      <div className="row" style={{ marginTop: 24 }}>
        {o.accessGranted && <Link href={`/learn/${o.courseSlug}`} className="btn btn-lg">Vào học ngay</Link>}
        {(o.status === 'CANCELLED' || o.status === 'EXPIRED') && <Link href={`/checkout/${o.courseSlug}`} className="btn btn-lg">Thanh toán lại</Link>}
        <Link href="/my-learning" className="btn btn-lg btn-ghost">Học của tôi</Link>
      </div>
    </div>
  );
}
