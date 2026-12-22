import { dateTime } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { ActionButton } from '@/components/ui';
import { LibraryBrowser } from './LibraryBrowser';

export const metadata = { title: 'Thư viện số' };

const MODE: Record<string, string> = { rest: 'REST API (DSpace 7 trở lên)', oai: 'OAI-PMH (DSpace 5, 6)' };

/** Kết nối thư viện số DSpace: trạng thái, tra cứu thử, thu thập OAI-PMH (quản trị). */
export default async function LibraryPage() {
  const [s, me]: [any, any] = await Promise.all([serverApi('/admin/library/status'), getMe()]);
  return (
    <div className="page">
      <PageHead title="Thư viện số" sub="LMS nối với thư viện số DSpace của trường. Giảng viên tìm tài liệu ở đây hoặc ngay trong bài học, gắn vào bài; học viên mở tài liệu trên thư viện theo quyền thư viện đặt." />
      {!s.enabled ? (
        <div className="card card-body">
          <h3>Chưa kết nối thư viện số</h3>
          <p className="small muted" style={{ marginTop: 8 }}>Quản trị máy chủ đặt biến LIBRARY_DSPACE_URL (địa chỉ REST của DSpace, ví dụ https://thuvien.truong.edu.vn/server) cho API và worker rồi khởi động lại. Thư viện DSpace 5, 6: đặt thêm LIBRARY_MODE=oai. Xem hướng dẫn cài đặt, mục Thư viện số.</p>
        </div>
      ) : (
        <>
          <div className="kpis">
            <div className="kpi"><span>Kết nối</span><b className={s.ok ? '' : 'text-bad'}>{s.ok ? 'Đang hoạt động' : 'Lỗi'}</b><small>{s.ok ? (s.version ?? s.name) : s.error}</small></div>
            <div className="kpi"><span>Cách nối</span><b style={{ fontSize: 17 }}>{MODE[s.mode] ?? s.mode}</b><small>{s.ui ? `giao diện ${s.ui}` : 'chưa có địa chỉ giao diện thư viện'}</small></div>
            <div className="kpi"><span>Đã gắn vào bài</span><b>{s.refs}</b><small>tài liệu, cập nhật lại mỗi {s.refreshHours} giờ</small></div>
            {s.mode === 'oai' && <div className="kpi"><span>Bản ghi đã thu thập</span><b>{s.records}</b><small>{s.sync?.lastOkAt ? `lần cuối ${dateTime(s.sync.lastOkAt)}` : 'chưa thu thập'}{s.sync?.pending ? ', còn trang chưa đọc, lần sau đọc tiếp' : ''}</small></div>}
          </div>
          {s.mode === 'oai' && me?.role === 'ADMIN' && (
            <div className="row" style={{ margin: '16px 0' }}>
              <ActionButton path="/admin/library/harvest" label="Thu thập ngay" done="Đã thu thập xong" />
              <ActionButton path="/admin/library/harvest?full=1" label="Thu thập lại từ đầu" confirmText="Thu thập lại toàn bộ bản ghi từ thư viện? Có thể mất vài phút với thư viện lớn." done="Đã thu thập lại" />
            </div>
          )}
          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-head"><h3>Tra cứu thư viện</h3><span className="small muted">{s.name}</span></div>
            <div className="card-body"><LibraryBrowser /></div>
          </div>
        </>
      )}
    </div>
  );
}
