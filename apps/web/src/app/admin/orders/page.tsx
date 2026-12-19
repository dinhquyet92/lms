'use client';
import { useEffect, useState } from 'react';
import { api, dateTime, METHOD_LABEL, ORDER_STATUS, vnd } from '@/lib/api';
import { ErrorBox, Loading } from '@/components/ui';

export default function AdminOrders() {
  const [filter, setFilter] = useState('pending');
  const [os, setOs] = useState<any[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = async (f = filter) => {
    setOs(null);
    setOs(await api(f === 'pending' ? '/admin/orders?status=PENDING&method=BANK_TRANSFER' : '/admin/orders'));
  };
  useEffect(() => { void load(filter); }, [filter]); // eslint-disable-line
  const confirm = async (o: any) => {
    setErr(null); setMsg(null);
    try {
      await api(`/admin/orders/${o.id}/confirm-transfer`, { body: { note: 'Đã đối chiếu sao kê' } });
      setMsg(`Đã xác nhận đơn ${o.code}. Hệ thống cấp quyền học và gửi email cho ${o.user.email}.`);
      await load();
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <>
      <h1>Đơn hàng và chuyển khoản</h1>
      <p className="muted" style={{ marginBottom: 14 }}>Kế toán đối chiếu sao kê theo nội dung chuyển khoản (mã đơn), rồi bấm xác nhận. Mọi lần xác nhận được ghi nhật ký kiểm toán.</p>
      <div className="tabs">
        <button className={filter === 'pending' ? 'on' : ''} onClick={() => setFilter('pending')}>Chờ xác nhận chuyển khoản</button>
        <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>Tất cả đơn</button>
      </div>
      <ErrorBox error={err} />
      {msg && <div className="alert ok">{msg}</div>}
      {!os ? <Loading /> : os.length === 0 ? <div className="card empty">Không có đơn nào chờ xác nhận</div> : (
        <div className="card">
          <table>
            <thead><tr><th>Mã đơn (nội dung CK)</th><th>Khách</th><th>Khóa học</th><th>Cách trả</th><th className="num">Số tiền</th><th>Thời gian</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>{os.map((o) => (
              <tr key={o.id}>
                <td style={{ fontFamily: 'monospace' }}>{o.code}</td>
                <td>{o.user.fullName}<br /><span className="muted small">{o.user.email}</span></td>
                <td>{o.course}</td><td>{METHOD_LABEL[o.method]}</td>
                <td className="num">{vnd(o.totalVnd)}</td>
                <td className="small">{dateTime(o.paidAt ?? o.createdAt)}</td>
                <td><span className={`badge ${o.status === 'PAID' ? 'ok' : o.status === 'PENDING' ? 'warn' : 'bad'}`}>{ORDER_STATUS[o.status]}</span></td>
                <td>{o.status === 'PENDING' && o.method === 'BANK_TRANSFER' && <button className="btn ok sm" onClick={() => confirm(o)}>Xác nhận đã nhận tiền</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
