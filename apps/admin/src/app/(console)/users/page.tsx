import { Search } from 'lucide-react';
import { date, initials } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { RoleSelect } from './RoleSelect';
import { ExtraTimeSelect } from './ExtraTimeSelect';
import { TotpReset } from './TotpReset';
import { SsoUnlink } from './SsoUnlink';

export const metadata = { title: 'Người dùng' };

export default async function Users({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = (await searchParams).q ?? '';
  const me = (await getMe())!;
  const us: any[] = await serverApi(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  return (
    <div className="page">
      <PageHead title="Người dùng" sub="Đổi vai trò sẽ đăng xuất người đó khỏi mọi thiết bị để quyền mới có hiệu lực ngay. Cột Thêm giờ thi cộng thời gian làm bài kiểm tra tính giờ cho người học cần hỗ trợ (khiếm thị, khó khăn vận động...)." />
      <form className="toolbar" action="/users">
        <div style={{ position: 'relative', width: 340 }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: 10 }} className="muted" />
          <input name="q" aria-label="Tìm người dùng" defaultValue={q} className="input input-sm" style={{ paddingLeft: 36 }} placeholder="Tìm theo tên hoặc email" />
        </div>
        <button className="btn btn-secondary btn-sm">Tìm</button>
        <span className="small muted">{us.length} người</span>
      </form>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Người dùng</th><th>Đơn vị</th><th>Vai trò</th><th>Thêm giờ thi</th><th>Xác thực hai lớp</th><th className="right">Khóa học</th><th className="right">Đơn hàng</th><th className="right">Thiết bị</th><th>Tham gia</th></tr></thead>
          <tbody>
            {us.map((u) => (
              <tr key={u.id}>
                <td><div className="row" style={{ flexWrap: 'nowrap' }}><span className="avatar avatar-sm">{initials(u.fullName || u.email)}</span><span>{u.fullName}<div className="tiny muted">{u.email}{u.needsPassword && !u.ssoLinked && ' · chưa đặt mật khẩu'}{!u.needsPassword && !u.emailVerified && ' · chưa xác minh email'}{u.ssoLinked && <> · <span data-sso="linked">đăng nhập SSO</span> <SsoUnlink id={u.id} name={u.fullName || u.email} /></>}</div></span></div></td>
                <td className="small">{u.org ?? <span className="muted">Cá nhân</span>}</td>
                <td>{u.id === me.id ? <span className="small">Quản trị (bạn)</span> : <RoleSelect id={u.id} role={u.role} name={u.fullName || u.email} />}</td>
                <td><ExtraTimeSelect id={u.id} value={u.extraTimePercent ?? 0} name={u.fullName || u.email} /></td>
                <td className="small">{u.totpEnabled ? <>Đã bật {u.id !== me.id && <TotpReset id={u.id} name={u.fullName || u.email} />}</> : u.role === 'LEARNER' ? <span className="muted">Không cần</span> : <span className="muted">Chưa bật</span>}</td>
                <td className="right num">{u.enrollments}</td>
                <td className="right num">{u.orders}</td>
                <td className="right num">{u.sessions}</td>
                <td className="small muted">{date(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
