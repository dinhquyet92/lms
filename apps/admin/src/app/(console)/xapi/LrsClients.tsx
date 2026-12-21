'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

/** Khóa cho công cụ bên ngoài: tạo (mật khẩu hiện một lần), thu hồi. */
export function LrsClients({ clients }: { clients: any[] }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState({ name: '', canRead: false, canWrite: true });
  const [made, setMade] = useState<{ key: string; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try { setMade(await api('/admin/lrs/clients', { body: f })); setF({ name: '', canRead: false, canWrite: true }); router.refresh(); }
    catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  const revoke = async (id: string, name: string) => {
    if (!window.confirm(`Thu hồi khóa "${name}"? Công cụ đang dùng khóa này sẽ không gửi, đọc được nữa.`)) return;
    try { await api(`/admin/lrs/clients/${id}/revoke`, { method: 'POST' }); toast.show('Đã thu hồi khóa'); router.refresh(); } catch (e: any) { toast.show(e.message); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>Khóa cho công cụ bên ngoài</h3></div>
      <div className="card-body stack">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <input className="input" style={{ maxWidth: 280 }} aria-label="Tên công cụ" placeholder="Tên công cụ, ví dụ: Phòng thí nghiệm ảo" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <label className="check"><input type="checkbox" checked={f.canWrite} onChange={(e) => setF({ ...f, canWrite: e.target.checked })} /> Được gửi statement</label>
          <label className="check"><input type="checkbox" checked={f.canRead} onChange={(e) => setF({ ...f, canRead: e.target.checked })} /> Được đọc statement</label>
          <button className="btn" disabled={busy || f.name.trim().length < 2 || (!f.canRead && !f.canWrite)} onClick={create}>Tạo khóa</button>
        </div>
        {made && (
          <div className="notice notice-warn" role="status">
            <span>Chép mật khẩu ngay, hệ thống không hiện lại. Khóa: <b className="num">{made.key}</b>. Mật khẩu: <b className="num" style={{ wordBreak: 'break-all' }}>{made.secret}</b></span>
          </div>
        )}
        <p className="small muted">Khóa có quyền đọc thấy nhật ký của mọi người học. Chỉ cấp quyền đọc cho hệ thống báo cáo bạn tin cậy.</p>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Tên</th><th>Khóa</th><th>Quyền</th><th>Dùng lần cuối</th><th /></tr></thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.id}>
                <td className="strong">{c.name}</td><td className="num small">{c.key}</td>
                <td className="small">{[c.canWrite && 'Gửi', c.canRead && 'Đọc'].filter(Boolean).join(', ')}</td>
                <td className="small">{c.lastUsedAt ? dateTime(c.lastUsedAt) : <span className="muted">Chưa dùng</span>}</td>
                <td className="right">{c.revokedAt ? <span className="tag">Đã thu hồi</span> : <button className="btn btn-text btn-sm" onClick={() => revoke(c.id, c.name)}>Thu hồi</button>}</td>
              </tr>
            ))}
            {!clients.length && <tr><td colSpan={5} className="muted">Chưa có khóa nào.</td></tr>}
          </tbody>
        </table>
      </div>
      {toast.node}
    </div>
  );
}
