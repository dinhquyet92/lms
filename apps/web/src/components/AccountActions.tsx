'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Download, Laptop, Smartphone, Trash2 } from 'lucide-react';
import { dateTime, relTime } from '@lms/ui/format';
import { api } from '@/lib/api';

const device = (ua?: string | null) => {
  if (!ua) return 'Thiết bị không rõ';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /node|undici/i.test(ua) ? 'Ứng dụng' : 'Trình duyệt';
  return `${br}${os ? ` trên ${os}` : ''}`;
};

export function AccountActions({ sessions, deleteRequest }: { sessions: any[]; deleteRequest: any }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const revoke = async (id: string) => { await api(`/me/sessions/${id}`, { method: 'DELETE' }); router.refresh(); };
  const requestDelete = async () => { await api('/me/delete-request', { method: 'POST' }); setConfirm(false); setMsg('Đã gửi yêu cầu xóa tài khoản. Quản trị sẽ xử lý và báo qua email.'); router.refresh(); };
  return (
    <>
      <div className="card" style={{ marginTop: 20 }}>
        <div className="card-head"><div><h3>Thiết bị đang đăng nhập</h3><p className="small muted" style={{ marginTop: 2 }}>Mỗi tài khoản đăng nhập tối đa 3 thiết bị cùng lúc. Đăng nhập thêm sẽ đăng xuất thiết bị cũ nhất.</p></div></div>
        {sessions.map((s) => (
          <div key={s.id} className="spread" style={{ padding: '14px 20px', borderBottom: '1px solid var(--line)' }}>
            <div className="row">{/Android|iPhone/.test(s.userAgent ?? '') ? <Smartphone size={22} /> : <Laptop size={22} />}
              <div><div className="strong">{device(s.userAgent)} {s.current && <span className="tag tag-ok">Thiết bị này</span>}</div><div className="small muted">Đăng nhập {dateTime(s.createdAt)}<span className="dot" />Dùng {relTime(s.lastSeenAt)}</div></div></div>
            {!s.current && <button className="btn btn-sm btn-ghost" onClick={() => revoke(s.id)}>Đăng xuất</button>}
          </div>
        ))}
      </div>
      <div className="card card-pad" style={{ marginTop: 20 }}>
        <h3>Dữ liệu cá nhân</h3>
        <p className="small muted" style={{ margin: '6px 0 16px' }}>Theo Luật Bảo vệ dữ liệu cá nhân, bạn có quyền tải về và yêu cầu xóa dữ liệu của mình. Đơn hàng và hóa đơn được giữ theo quy định kế toán nhưng không còn gắn với tên, email của bạn.</p>
        {msg && <div className="notice notice-ok" style={{ marginBottom: 12 }}>{msg}</div>}
        <div className="row">
          <a className="btn btn-ghost" href="/api/me/export"><Download size={18} />Tải dữ liệu của tôi</a>
          {deleteRequest?.status === 'OPEN' ? <span className="tag tag-warn">Đã gửi yêu cầu xóa ngày {dateTime(deleteRequest.createdAt)}</span>
            : !confirm ? <button className="btn btn-danger" onClick={() => setConfirm(true)}><Trash2 size={18} />Yêu cầu xóa tài khoản</button>
            : <><span className="small">Xóa tài khoản sẽ mất quyền học mọi khóa. Gửi yêu cầu?</span><button className="btn btn-danger btn-sm" onClick={requestDelete}>Gửi yêu cầu xóa</button><button className="btn btn-ghost btn-sm" onClick={() => setConfirm(false)}>Thôi</button></>}
        </div>
      </div>
    </>
  );
}
