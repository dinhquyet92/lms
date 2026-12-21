import { PageHead } from '@/components/PageHead';
import { serverApi } from '@/lib/server';
import { LrsClients } from './LrsClients';

export const metadata = { title: 'Kho xAPI' };

export default async function XapiPage() {
  const d: any = await serverApi('/admin/lrs');
  return (
    <div className="page" style={{ maxWidth: 1080 }}>
      <PageHead title="Kho xAPI (LRS)" sub="Nơi nội dung cmi5 và các công cụ bên ngoài gửi, đọc nhật ký học tập theo chuẩn xAPI 1.0.3." />
      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card card-pad">
          <h3 style={{ marginBottom: 8 }}>Địa chỉ kho</h3>
          <p className="num" style={{ wordBreak: 'break-all' }}>{d.endpoint}</p>
          <p className="small muted" style={{ marginTop: 8 }}>Đã nhận {d.statements} statement. Công cụ bên ngoài dùng địa chỉ này cùng một khóa bên dưới (HTTP Basic, key:secret).</p>
        </div>
        <div className="card card-pad">
          <h3 style={{ marginBottom: 8 }}>Chuyển sang LRS bên ngoài</h3>
          {d.forward.configured ? (
            <p className="small">Đang chuyển tới <span className="num">{d.forward.endpoint}</span>. Còn {d.forward.pending} bản ghi chờ gửi.</p>
          ) : <p className="small muted">Chưa bật. Đặt XAPI_FORWARD_ENDPOINT, XAPI_FORWARD_KEY, XAPI_FORWARD_SECRET trong cấu hình máy chủ để tự gửi mọi nhật ký học tập sang một LRS như Learning Locker hay SCORM Cloud.</p>}
          {d.forward.lastAt && <p className="small muted" style={{ marginTop: 6 }}>Lần gửi gần nhất: {new Date(d.forward.lastAt).toLocaleString('vi-VN')}</p>}
        </div>
      </div>
      <LrsClients clients={d.clients} />
    </div>
  );
}
