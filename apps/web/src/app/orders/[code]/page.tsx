'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, dateTime, METHOD_LABEL, vnd } from '@/lib/api';
import { ErrorBox, Loading } from '@/components/ui';

/**
 * Return URL của VNPay trỏ về trang này. Trang KHÔNG tin tham số trên URL:
 * chỉ đọc trạng thái đơn từ API (do IPN cập nhật) và hỏi lại vài giây một lần.
 */
export default function OrderPage() {
  const { code } = useParams<{ code: string }>();
  const [o, setO] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await api(`/orders/${code}`);
        if (stop) return;
        setO(r);
        if (r.status === 'PENDING' && r.method !== 'BANK_TRANSFER') setTimeout(tick, 2000);
        else if (r.status === 'PAID' && !r.accessGranted) setTimeout(tick, 1000);
        else if (r.method === 'BANK_TRANSFER' && r.status === 'PENDING') setTimeout(tick, 5000);
      } catch (e: any) { setErr(e.message); }
    };
    void tick();
    return () => { stop = true; };
  }, [code]);

  if (err) return <ErrorBox error={err} />;
  if (!o) return <Loading />;
  return (
    <div className="narrow" style={{ maxWidth: 620 }}>
      <div className="card">
        {o.status === 'PAID' ? (
          <div className="alert ok"><b>Thanh toán thành công.</b> {o.accessGranted ? 'Bạn đã có quyền học.' : 'Đang cấp quyền học…'}</div>
        ) : o.status === 'CANCELLED' ? (
          <div className="alert err"><b>Giao dịch không thành công hoặc đã hủy.</b> Bạn chưa bị trừ tiền cho đơn này.</div>
        ) : o.method === 'BANK_TRANSFER' ? (
          <div className="alert warn"><b>Đơn đang chờ chuyển khoản.</b> Sau khi kế toán xác nhận đã nhận tiền, bạn sẽ có quyền học và nhận email.</div>
        ) : (
          <div className="alert info"><b>Đang xác nhận thanh toán với VNPay…</b> Trang tự cập nhật.</div>
        )}
        <h1 style={{ fontSize: 21 }}>Đơn hàng {o.code}</h1>
        <dl className="kv" style={{ marginTop: 14 }}>
          <dt>Khóa học</dt><dd>{o.items.map((i: any) => i.title).join(', ')}</dd>
          <dt>Cách thanh toán</dt><dd>{METHOD_LABEL[o.method]}</dd>
          {o.discountVnd > 0 && <><dt>Giảm giá</dt><dd>−{vnd(o.discountVnd)} ({o.couponCode})</dd></>}
          <dt>Số tiền</dt><dd>{vnd(o.totalVnd)}</dd>
          <dt>Tạo lúc</dt><dd>{dateTime(o.createdAt)}</dd>
          {o.paidAt && <><dt>Thanh toán lúc</dt><dd>{dateTime(o.paidAt)}</dd></>}
        </dl>
        {o.bank && o.status === 'PENDING' && (
          <div className="card" style={{ marginTop: 18, background: '#fafbfc' }}>
            <h3>Thông tin chuyển khoản</h3>
            <dl className="kv">
              <dt>Ngân hàng</dt><dd>{o.bank.bankName}</dd>
              <dt>Số tài khoản</dt><dd>{o.bank.accountNo}</dd>
              <dt>Chủ tài khoản</dt><dd>{o.bank.accountName}</dd>
              <dt>Số tiền</dt><dd>{vnd(o.bank.amountVnd)}</dd>
              <dt>Nội dung</dt><dd style={{ fontFamily: 'monospace', fontSize: 16 }}>{o.bank.content}</dd>
            </dl>
            <p className="hint" style={{ marginTop: 10 }}>Bản demo dùng tài khoản mẫu. Khi chạy thật, trang này hiện mã VietQR có sẵn số tiền và nội dung.</p>
          </div>
        )}
        {o.accessGranted && <Link href={`/learn/${o.courseSlug}`} className="btn lg block ok" style={{ marginTop: 16 }}>Vào học ngay</Link>}
      </div>
    </div>
  );
}
