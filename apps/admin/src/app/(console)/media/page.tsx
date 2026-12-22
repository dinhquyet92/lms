import { clock, relTime } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { Upload, AutoRefresh } from './Upload';
import { Captions } from './Captions';

export const metadata = { title: 'Thư viện video' };
const ST: Record<string, [string, string]> = { PENDING_UPLOAD: ['Đang tải lên', 'warn'], UPLOADED: ['Chờ xử lý', 'warn'], PROCESSING: ['Đang chuyển mã', 'brand'], READY: ['Sẵn sàng', 'ok'], FAILED: ['Lỗi', 'bad'] };
const mb = (b: number) => `${(Number(b) / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

export default async function Media() {
  const ms: any[] = await serverApi('/admin/media');
  const busy = ms.some((m) => m.status === 'UPLOADED' || m.status === 'PROCESSING');
  return (
    <div className="page">
      <PageHead title="Thư viện video" sub="Video gốc được chuyển sang HLS 360p và 720p, mã hóa AES-128. Học viên chỉ xem qua liên kết có chữ ký và hết hạn. Mỗi video nên có phụ đề để người khiếm thính học được." actions={<Upload />} />
      {busy && <AutoRefresh />}
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Tên file</th><th>Trạng thái</th><th className="right">Thời lượng</th><th>Độ phân giải</th><th className="right">Dung lượng gốc</th><th>Tải lên</th><th>Phụ đề</th></tr></thead>
          <tbody>
            {ms.map((m) => (
              <tr key={m.id}>
                <td className="strong">{m.filename}{m.error && <div className="tiny" style={{ color: 'var(--bad)' }}>{m.error}</div>}</td>
                <td><span className={`tag tag-${ST[m.status][1]}`}>{ST[m.status][0]}</span></td>
                <td className="right num">{m.durationSec ? clock(m.durationSec) : ''}</td>
                <td className="small">{(m.renditions ?? []).join(', ')}</td>
                <td className="right num small">{mb(m.sizeBytes)}</td>
                <td className="small muted">{relTime(m.createdAt)}</td>
                <td style={{ minWidth: 220 }}><Captions asset={m} /></td>
              </tr>
            ))}
            {!ms.length && <tr><td colSpan={7} className="empty">Chưa có video nào.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
