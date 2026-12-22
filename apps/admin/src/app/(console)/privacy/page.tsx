import { dateTime } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { ActionButton } from '@/components/ui';

export const metadata = { title: 'Dữ liệu cá nhân' };

export default async function Privacy() {
  const rs: any[] = await serverApi('/admin/data-requests');
  return (
    <div className="page">
      <PageHead title="Yêu cầu về dữ liệu cá nhân" sub="Theo Luật Bảo vệ dữ liệu cá nhân: người học tự tải dữ liệu của mình ở trang tài khoản, còn yêu cầu xóa do quản trị xử lý tại đây." />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Người yêu cầu</th><th>Loại</th><th>Gửi lúc</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>
            {rs.map((r) => (
              <tr key={r.id}>
                <td>{r.email}</td>
                <td>{r.kind === 'DELETE' ? 'Xóa tài khoản và dữ liệu' : 'Xuất dữ liệu'}</td>
                <td className="small">{dateTime(r.createdAt)}</td>
                <td>{r.status === 'OPEN' ? <span className="tag tag-warn">Chờ xử lý</span> : <span className="tag tag-ok">Đã xử lý {dateTime(r.completedAt)}</span>}</td>
                <td className="right">{r.status === 'OPEN' && r.kind === 'DELETE' && (
                  <ActionButton path={`/admin/data-requests/${r.id}/complete`} className="btn btn-danger btn-sm" label="Ẩn danh hóa tài khoản"
                    confirmText={`Ẩn danh hóa tài khoản ${r.email}? Tên, email, phiên đăng nhập, ghi chú, tiến độ, bài làm, bài nộp, nhật ký học tập (xAPI), chứng chỉ và huy hiệu, liên kết LTI bị xóa; quyền học kết thúc. Đơn hàng và hóa đơn được giữ (chứng từ kế toán) nhưng không còn gắn với tên, email. Không hoàn tác được.`} done="Đã ẩn danh hóa tài khoản" />
                )}</td>
              </tr>
            ))}
            {!rs.length && <tr><td colSpan={5} className="empty">Chưa có yêu cầu nào.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
