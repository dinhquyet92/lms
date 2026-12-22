import { dateTime } from '@lms/ui/format';
import { serverApiPaged } from '@/lib/server';
import { ListFilter, Pager } from '@/components/Pager';
import { PageHead } from '@/components/PageHead';

export const metadata = { title: 'Nhật ký thao tác' };

const ACTION: Record<string, string> = {
  'course.create': 'Tạo khóa học', 'course.update': 'Sửa thông tin khóa học', 'course.publish': 'Xuất bản khóa học', 'course.unpublish': 'Ngừng bán khóa học',
  'order.confirm_transfer': 'Xác nhận chuyển khoản', 'order.transfer_claim': 'Ghi nhận tiền chuyển khoản', 'order.transfer_approve': 'Duyệt chuyển khoản', 'order.transfer_reject': 'Bỏ ghi nhận chuyển khoản',
  'order.resolve_gateway': 'Ghi nhận thanh toán theo tra cứu VNPay', 'system.replay_event': 'Chạy lại việc nền', 'privacy.export': 'Tải dữ liệu cá nhân', 'auth.password_change': 'Đổi mật khẩu', 'order.refund': 'Hoàn tiền đơn hàng', 'order.paid': 'Đơn được thanh toán',
  'project.create': 'Tạo dự án', 'project.import': 'Nhập người học từ Excel', 'project.invite': 'Gửi lời mời', 'project.generate_codes': 'Sinh mã kích hoạt',
  'auth.login': 'Đăng nhập', 'auth.login_failed': 'Đăng nhập sai mật khẩu', 'auth.logout': 'Đăng xuất', 'auth.totp_enable': 'Bật xác thực hai lớp', 'auth.totp_reset': 'Đặt lại xác thực hai lớp',
  'report.export': 'Xuất báo cáo có dữ liệu cá nhân', 'order.transfer_auto': 'Tự ghi nhận chuyển khoản từ ngân hàng', 'coupon.create': 'Tạo mã giảm giá', 'coupon.update': 'Sửa mã giảm giá',
  'bundle.create': 'Tạo combo', 'bundle.update': 'Sửa combo', 'system.rotate_key': 'Thay khóa ký', 'privacy.delete_request': 'Yêu cầu xóa dữ liệu',
  'project.remove_member': 'Gỡ người học khỏi dự án', 'project.contract_paid': 'Cập nhật thanh toán hợp đồng', 'user.role': 'Đổi vai trò', 'privacy.delete_done': 'Ẩn danh hóa tài khoản',
};

export default async function Audit({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const { rows: xs, total } = await serverApiPaged<any>(`/admin/audit${qs ? `?${qs}` : ''}`);
  return (
    <div className="page">
      <PageHead title="Nhật ký thao tác" sub="Thao tác quản trị, đăng nhập, đăng xuất và xuất báo cáo có dữ liệu cá nhân. Cơ sở dữ liệu chặn sửa và xóa nhật ký." />
      <ListFilter sp={sp} placeholder="Email người thực hiện, mã đối tượng hoặc thao tác" keep={['action']} />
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
        <Pager base="/audit" sp={sp} total={total} />
      </div>
    </div>
  );
}
