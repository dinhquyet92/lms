import { dateTime } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { ActionButton } from '@/components/ui';

export const metadata = { title: 'Hàng đợi xử lý' };

const TYPE: Record<string, string> = {
  OrderPaid: 'Đơn được thanh toán (mở khóa học, email, hóa đơn)', OrderRefunded: 'Hoàn tiền (email, hủy hóa đơn)', EmailRequested: 'Gửi email',
  MediaUploaded: 'Chuyển mã video', CourseCompleted: 'Cấp chứng chỉ',
};

/** Worker còn chạy không, sự kiện nào lỗi hết số lần thử (hàng chờ lỗi) hay kẹt lâu chưa xử lý. */
export default async function System() {
  const [q, keys]: [any, any[]] = await Promise.all([serverApi('/admin/system/queue'), serverApi('/admin/keys')]);
  return (
    <div className="page">
      <PageHead title="Hàng đợi xử lý" sub="Việc chạy nền sau mỗi thanh toán, hoàn tiền, email, video. Việc lỗi được thử lại 8 lần; vẫn lỗi thì nằm ở đây chờ chạy lại." />
      <div className="kpis">
        <div className="kpi"><span>Worker</span><b className={q.workerOk ? '' : 'text-bad'}>{q.workerOk ? 'Đang chạy' : 'Không chạy'}</b><small>{q.workerBeatAt ? `nhịp cuối ${dateTime(q.workerBeatAt)}` : 'không có nhịp trong 3 phút qua'}</small></div>
        <div className="kpi"><span>Lỗi hết số lần thử</span><b>{q.dead}</b><small>cần xem lỗi rồi chạy lại</small></div>
        <div className="kpi"><span>Chờ quá 10 phút</span><b>{q.stuck}</b><small>tự phát lại sau 20 phút</small></div>
      </div>
      {!q.workerOk && <div className="notice notice-bad" style={{ margin: '16px 0' }} role="alert">Worker không chạy: khách trả tiền xong chưa được mở khóa học, email và hóa đơn chưa gửi. Khởi động lại dịch vụ worker (docker compose up -d worker).</div>}
      <div className="card table-wrap" style={{ marginTop: 16 }}>
        <table className="table">
          <thead><tr><th>Tạo lúc</th><th>Việc</th><th>Số lần phát</th><th>Lỗi gần nhất</th><th /></tr></thead>
          <tbody>
            {q.events.map((e: any) => (
              <tr key={e.id}>
                <td className="small nowrap">{dateTime(e.createdAt)}</td>
                <td className="small">{TYPE[e.type] ?? e.type}{e.deadAt ? <div><span className="tag tag-bad">Hết số lần thử</span></div> : <div><span className="tag tag-warn">Đang chờ</span></div>}</td>
                <td className="num">{e.attempts}</td>
                <td className="tiny muted" style={{ maxWidth: 420, wordBreak: 'break-word' }}>{e.lastError ?? ''}</td>
                <td className="right">{e.deadAt && <ActionButton path={`/admin/system/queue/${e.id}/replay`} label="Chạy lại" confirmText="Chạy lại việc này? Chỉ nên chạy lại sau khi đã sửa nguyên nhân lỗi." done="Đã đưa lại vào hàng đợi" />}</td>
              </tr>
            ))}
            {!q.events.length && <tr><td colSpan={5} className="empty">Không có việc lỗi hay bị kẹt.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card table-wrap" style={{ marginTop: 24 }}>
        <div className="card-head"><span className="strong">Khóa ký số</span><span className="tiny muted">LMS ký huy hiệu Open Badges và JWT gửi nền tảng LTI bằng hai khóa riêng. Thay khóa khi nghi bị lộ; khóa cũ vẫn được công bố để kiểm tra chữ ký đã phát.</span></div>
        <table className="table">
          <thead><tr><th>Mục đích</th><th>Mã khóa</th><th>Tạo lúc</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.kid}>
                <td>{({ badge: 'Huy hiệu', lti: 'LTI', shared: 'Dùng chung (bản cũ)' } as Record<string, string>)[k.purpose] ?? k.purpose}</td>
                <td className="mono tiny">{k.kid}</td>
                <td className="small">{dateTime(k.createdAt)}</td>
                <td>{k.retiredAt ? <span className="tag">Đã thay {dateTime(k.retiredAt)}</span> : <span className="tag tag-ok">Đang ký</span>}</td>
              </tr>
            ))}
            {!keys.length && <tr><td colSpan={4} className="empty">Chưa có khóa: khóa được tạo khi ký lần đầu.</td></tr>}
          </tbody>
        </table>
        <div className="card-body row">
          <ActionButton path="/admin/keys/badge/rotate" label="Thay khóa ký huy hiệu" confirmText="Tạo khóa mới để ký huy hiệu từ nay? Huy hiệu đã phát vẫn kiểm tra được." done="Đã thay khóa" />
          <ActionButton path="/admin/keys/lti/rotate" label="Thay khóa LTI" confirmText="Tạo khóa mới cho LTI? Các nền tảng đọc JWKS sẽ nhận khóa mới, khóa cũ vẫn được công bố." done="Đã thay khóa" />
        </div>
      </div>
    </div>
  );
}
