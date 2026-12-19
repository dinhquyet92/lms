'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, SOURCE_LABEL, vnd } from '@/lib/api';
import { Loading } from '@/components/ui';

export default function Dashboard() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api('/admin/dashboard').then(setD).catch(() => {}); }, []);
  if (!d) return <Loading />;
  return (
    <>
      <h1>Tổng quan</h1>
      <p className="muted" style={{ marginBottom: 18 }}>Số liệu trên dữ liệu mẫu của bản demo</p>
      <div className="grid g4">
        <div className="stat"><span className="muted small">Doanh thu bán lẻ</span><b>{vnd(d.revenueVnd)}</b></div>
        <div className="stat"><span className="muted small">Đơn đã thanh toán</span><b>{d.paidOrders}</b></div>
        <div className="stat"><span className="muted small">Chuyển khoản chờ xác nhận</span><b style={{ color: d.pendingTransfers ? 'var(--warn)' : undefined }}>{d.pendingTransfers}</b>
          {d.pendingTransfers > 0 && <Link href="/admin/orders" className="small">Xử lý →</Link>}</div>
        <div className="stat"><span className="muted small">Dự án đang chạy</span><b>{d.activeProjects}</b></div>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        <h2>Quyền học theo nguồn</h2>
        <p className="muted small">Mọi nguồn đi qua cùng một dịch vụ cấp quyền; trang học không cần biết người học trả bằng cách nào.</p>
        <table><tbody>{Object.entries(d.enrollmentsBySource).map(([k, v]) => <tr key={k}><td>{SOURCE_LABEL[k]}</td><td className="num">{v as number}</td></tr>)}</tbody></table>
      </div>
    </>
  );
}
