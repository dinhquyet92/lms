import { dateTime } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';

export const metadata = { title: 'Nhật ký thao tác' };

const ACTION: Record<string, string> = {
  'course.create': 'Tạo khóa học', 'course.update': 'Sửa thông tin khóa học', 'course.publish': 'Xuất bản khóa học', 'course.unpublish': 'Ngừng bán khóa học',
  'order.confirm_transfer': 'Xác nhận chuyển khoản', 'order.transfer_claim': 'Ghi nhận tiền chuyển khoản', 'order.transfer_approve': 'Duyệt chuyển khoản', 'order.transfer_reject': 'Bỏ ghi nhận chuyển khoản',
  'order.resolve_gateway': 'Ghi nhận thanh toán theo tra cứu VNPay', 'system.replay_event': 'Chạy lại việc nền', 'privacy.export': 'Tải dữ liệu cá nhân', 'auth.password_change': 'Đổi mật khẩu', 'order.refund': 'Hoàn tiền đơn hàng', 'order.paid': 'Đơn được thanh toán',
  'project.create': 'Tạo dự án', 'project.import': 'Nhập người học từ Excel', 'project.invite': 'Gửi lời mời', 'project.generate_codes': 'Sinh mã kích hoạt',
  'project.remove_member': 'Gỡ người học khỏi dự án', 'project.contract_paid': 'Cập nhật thanh toán hợp đồng', 'user.role': 'Đổi vai trò', 'privacy.delete_done': 'Ẩn danh hóa tài khoản',
};

export default async function Audit() {
  const xs: any[] = await serverApi('/admin/audit');
  return (
    <div className="page">
      <PageHead title="Nhật ký thao tác" sub="Mọi thao tác quản trị quan trọng được ghi lại, không sửa hay xóa được từ giao diện." />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Thời điểm</th><th>Người thực hiện</th><th>Thao tác</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead>
          <tbody>
            {xs.map((a) => (
              <tr key={a.id}>
                <td className="small nowrap">{dateTime(a.createdAt)}</td>
                <td className="small">{a.actorEmail ?? 'Hệ thống'}</td>
                <td>{ACTION[a.action] ?? a.action}</td>
                <td className="small muted">{a.entity}</td>
                <td className="tiny muted" style={{ maxWidth: 380, wordBreak: 'break-word' }}>{a.data ? Object.entries(a.data).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · ') : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
