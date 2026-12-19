import { dateTime } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';

export const metadata = { title: 'Hộp thư mô phỏng' };

export default async function Mailbox() {
  const ms: any[] = await serverApi('/admin/mailbox');
  return (
    <div className="page" style={{ maxWidth: 960 }}>
      <PageHead title="Hộp thư mô phỏng" sub="Bản demo không gửi email thật. Email hệ thống gửi (đặt mật khẩu, lời mời, biên nhận, chứng chỉ) được lưu ở đây. Đặt EMAIL_DRIVER=smtp để gửi thật." />
      <div className="card">
        {ms.map((m) => (
          <details key={m.id} style={{ borderBottom: '1px solid var(--line)' }}>
            <summary className="spread" style={{ padding: '14px 20px' }}>
              <span className="grow"><span className="strong small">{m.subject}</span><br /><span className="tiny muted">Đến {m.to}</span></span>
              <span className="tiny muted nowrap">{dateTime(m.createdAt)}</span>
            </summary>
            <div style={{ padding: '0 20px 16px' }}><div className="mail-body">{m.body}</div></div>
          </details>
        ))}
        {!ms.length && <div className="empty">Chưa có email nào.</div>}
      </div>
    </div>
  );
}
