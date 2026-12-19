'use client';
import { useEffect, useState } from 'react';
import { api, dateTime } from '@/lib/api';
import { Loading } from '@/components/ui';

const ACTION: Record<string, string> = {
  'order.confirm_transfer': 'Xác nhận chuyển khoản', 'project.create': 'Tạo dự án', 'project.import_excel': 'Nhập file Excel',
  'project.invite': 'Gửi lời mời', 'project.generate_codes': 'Sinh mã kích hoạt', 'project.remove_member': 'Gỡ người học',
  'project.contract_paid': 'Cập nhật thanh toán hợp đồng', 'course.update': 'Sửa khóa học',
};

export default function Audit() {
  const [ls, setLs] = useState<any[] | null>(null);
  useEffect(() => { api('/admin/audit').then(setLs); }, []);
  if (!ls) return <Loading />;
  return (
    <>
      <h1>Nhật ký kiểm toán</h1>
      <p className="muted" style={{ marginBottom: 16 }}>Ai làm gì, lúc nào, với thao tác cấp quyền, xác nhận tiền và tạo dự án.</p>
      <div className="card">
        <table>
          <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Thao tác</th><th>Chi tiết</th></tr></thead>
          <tbody>{ls.map((l) => (
            <tr key={l.id}><td className="small">{dateTime(l.createdAt)}</td><td className="small">{l.actorEmail}</td><td>{ACTION[l.action] ?? l.action}</td>
              <td className="small muted" style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{JSON.stringify(l.data)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
