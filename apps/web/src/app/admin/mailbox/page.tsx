'use client';
import { useEffect, useState } from 'react';
import { api, dateTime } from '@/lib/api';
import { Loading } from '@/components/ui';

/** Demo không gửi email thật: worker ghi email vào đây để xem link lời mời, đặt mật khẩu. */
export default function Mailbox() {
  const [ms, setMs] = useState<any[] | null>(null);
  useEffect(() => { api('/admin/mailbox').then(setMs); }, []);
  if (!ms) return <Loading />;
  const linkify = (t: string) => t.split(/(https?:\/\/\S+)/g).map((p, i) => (/^https?:/.test(p) ? <a key={i} href={p.replace(/^https?:\/\/[^/]+/, '')}>{p}</a> : p));
  return (
    <>
      <h1>Hộp thư mô phỏng</h1>
      <p className="muted" style={{ marginBottom: 16 }}>Email hệ thống gửi đi (xác nhận đơn, lời mời, đặt mật khẩu). Khi chạy thật, worker gửi qua SMTP hoặc dịch vụ email.</p>
      <div className="card">
        {ms.length === 0 ? <div className="empty">Chưa có email nào</div> : ms.map((m) => (
          <div className="mail" key={m.id}>
            <div className="spread"><b>{m.subject}</b><span className="muted small">{dateTime(m.createdAt)}</span></div>
            <div className="small muted">Đến: {m.to}</div>
            <pre>{linkify(m.body)}</pre>
          </div>
        ))}
      </div>
    </>
  );
}
