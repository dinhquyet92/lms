'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Copy } from 'lucide-react';
import { dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

const EMPTY = { name: '', issuer: '', clientId: '', deploymentIds: '', authLoginUrl: '', authTokenUrl: '', jwksUrl: '' };
const FIELDS: [keyof typeof EMPTY, string, string][] = [
  ['name', 'Tên gọi', 'Moodle Trường Đại học X'],
  ['issuer', 'Platform ID (issuer)', 'https://moodle.truong.edu.vn'],
  ['clientId', 'Client ID', 'Nền tảng cấp khi thêm công cụ'],
  ['deploymentIds', 'Deployment ID (cách nhau bởi dấu phẩy)', '1'],
  ['authLoginUrl', 'Authentication request URL', 'https://moodle.truong.edu.vn/mod/lti/auth.php'],
  ['authTokenUrl', 'Access token URL', 'https://moodle.truong.edu.vn/mod/lti/token.php'],
  ['jwksUrl', 'Public keyset URL', 'https://moodle.truong.edu.vn/mod/lti/certs.php'],
];

export function Lti({ data }: { data: any }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  // Chọn khóa được mở cho một nền tảng: nền tảng chỉ mở được các khóa trong danh sách này
  const [editing, setEditing] = useState<{ id: string; ids: string[] } | null>(null);
  const courseTitle = (id: string) => data.courses.find((c: any) => c.id === id)?.title ?? id;
  const run = async (fn: () => Promise<any>, done: string | ((r: any) => string)) => {
    setBusy(true);
    try { const r = await fn(); toast.show(typeof done === 'string' ? done : done(r)); router.refresh(); return true; } catch (e: any) { toast.show(e.message); return false; } finally { setBusy(false); }
  };
  const copy = (v: string) => { navigator.clipboard?.writeText(v).then(() => toast.show('Đã chép'), () => toast.show(v)); };
  const tool = data.tool;
  const rows: [string, string][] = [
    ['Tool URL (Target link URI)', tool.targetExample], ['Initiate login URL', tool.loginUrl], ['Redirection URI(s)', tool.launchUrl],
    ['Deep Linking URL', tool.deepLinkUrl], ['Public keyset URL (JWKS)', tool.jwksUrl], ['Tool domain', tool.domain],
  ];
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head"><h3>Thông tin công cụ để nhập vào nền tảng</h3></div>
        <div className="table-wrap">
          <table className="table"><tbody>
            {rows.map(([k, v]) => (
              <tr key={k}><td style={{ width: 260 }} className="strong">{k}</td><td className="num small" style={{ wordBreak: 'break-all' }}>{v}</td>
                <td className="right"><button className="icon-btn" aria-label={`Chép ${k}`} title="Chép" onClick={() => copy(v)}><Copy size={15} /></button></td></tr>
            ))}
          </tbody></table>
        </div>
        <p className="small muted card-body">Trên Moodle: Quản trị trang, Plugin, Công cụ bên ngoài, Thêm công cụ thủ công, chọn LTI 1.3, khóa công khai kiểu "Keyset URL". Bật "Deep Linking", dịch vụ điểm "Sử dụng dịch vụ này để đồng bộ điểm và tạo cột", danh sách lớp "Sử dụng dịch vụ này". Mỗi liên kết dẫn tới một khóa: chọn bằng Deep Linking hoặc thêm tham số tùy biến course=&lt;mã khóa&gt;.</p>
      </div>

      <div className="card">
        <div className="card-head"><h3>Nền tảng đã đăng ký ({data.platforms.length})</h3></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tên</th><th>Issuer, Client ID</th><th>Deployment</th><th>Khóa được mở</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>
              {data.platforms.map((p: any) => (
                <tr key={p.id}><td className="strong">{p.name}</td><td className="small"><div className="num">{p.issuer}</div><div className="muted num">{p.clientId}</div></td>
                  <td className="small num">{p.deploymentIds.join(', ') || <span className="muted">Mọi deployment</span>}</td>
                  <td className="small">{p.allowedCourseIds.length ? p.allowedCourseIds.map(courseTitle).join(', ') : <span className="muted">Chưa mở khóa nào</span>}
                    <div><button className="btn btn-text btn-sm" disabled={busy} onClick={() => setEditing({ id: p.id, ids: [...p.allowedCourseIds] })}>Chọn khóa</button></div></td>
                  <td>{p.active ? <span className="tag tag-ok">Đang bật</span> : <span className="tag">Đã tắt</span>}</td>
                  <td className="right"><button className="btn btn-text btn-sm" disabled={busy} onClick={() => run(() => api(`/admin/lti/platforms/${p.id}`, { method: 'PATCH', body: { active: !p.active } }), p.active ? 'Đã tắt nền tảng' : 'Đã bật nền tảng')}>{p.active ? 'Tắt' : 'Bật'}</button></td></tr>
              ))}
              {!data.platforms.length && <tr><td colSpan={6} className="muted">Chưa có nền tảng nào.</td></tr>}
            </tbody>
          </table>
        </div>
        {editing && (
          <form className="card-body stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api(`/admin/lti/platforms/${editing.id}`, { method: 'PATCH', body: { allowedCourseIds: editing.ids } }), 'Đã lưu danh sách khóa')) setEditing(null); }}>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="strong">Khóa được mở cho {data.platforms.find((x: any) => x.id === editing.id)?.name}</legend>
              <p className="small muted">Giáo viên trên nền tảng chỉ chọn và mở được các khóa đánh dấu ở đây. Học viên vào qua LTI được học miễn phí khóa đó, kể cả khóa trả phí, nên chỉ mở khóa thuộc hợp đồng với đơn vị.</p>
              {data.courses.map((c: any) => (
                <label key={c.id} className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={editing.ids.includes(c.id)} onChange={(e) => setEditing({ ...editing, ids: e.target.checked ? [...editing.ids, c.id] : editing.ids.filter((x) => x !== c.id) })} />
                  {c.title}{c.accessMode === 'PAID' ? <span className="tag">Trả phí</span> : null}
                </label>
              ))}
            </fieldset>
            <div className="row"><button className="btn" disabled={busy}>Lưu</button><button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Hủy</button></div>
          </form>
        )}
        <form className="card-body stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api('/admin/lti/platforms', { body: { ...f, deploymentIds: f.deploymentIds.split(',').map((x) => x.trim()).filter(Boolean) } }), 'Đã đăng ký nền tảng')) setF(EMPTY); }}>
          <h3 style={{ fontSize: 15 }}>Đăng ký nền tảng mới</h3>
          <div className="grid-2" style={{ gap: 12 }}>
            {FIELDS.map(([k, label, ph]) => (
              <div className="field" style={{ margin: 0 }} key={k}><label className="label" htmlFor={`lti-${k}`}>{label}</label>
                <input id={`lti-${k}`} className="input" placeholder={ph} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} required={k !== 'deploymentIds'} /></div>
            ))}
          </div>
          <div className="row"><button className="btn" disabled={busy}>Đăng ký nền tảng</button><span className="small muted">Các giá trị này nền tảng hiện ra sau khi bạn thêm công cụ ở bên đó.</span></div>
        </form>
      </div>

      <div className="card">
        <div className="card-head"><h3>Lớp học đã liên kết ({data.links.length})</h3></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Lớp trên nền tảng</th><th>Khóa học</th><th className="right">Học viên</th><th>Gửi điểm</th><th>Đồng bộ lớp</th><th /></tr></thead>
            <tbody>
              {data.links.map((l: any) => (
                <tr key={l.id}>
                  <td><div className="strong">{l.contextTitle ?? l.title ?? 'Không tên'}</div><div className="small muted">{l.platform}</div></td>
                  <td>{l.course}</td>
                  <td className="right num">{l.members}</td>
                  <td>{l.ags ? (l.gradeErrors ? <span className="tag tag-warn">{l.gradeErrors} lỗi gửi</span> : <span className="tag tag-ok">Có</span>) : <span className="muted small">Không</span>}</td>
                  <td className="small">{l.nrps ? (l.lastSyncAt ? `Lần cuối ${dateTime(l.lastSyncAt)}` : 'Chưa đồng bộ') : <span className="muted">Không có</span>}</td>
                  <td className="right">{l.nrps && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(() => api(`/admin/lti/links/${l.id}/sync`, { method: 'POST' }), (r) => `Đã đọc ${r.seen} học viên, ghi danh thêm ${r.added}`)}>Đồng bộ lớp</button>}</td>
                </tr>
              ))}
              {!data.links.length && <tr><td colSpan={6} className="muted">Chưa có lớp nào mở khóa học qua LTI.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="small muted card-body">Điểm gửi về là điểm tổng theo trọng số của khóa (khóa không có bài tính điểm thì là tỉ lệ bài đã học), kèm trạng thái hoàn thành. Tài khoản học viên từ nền tảng là tài khoản riêng, không gộp theo email.</p>
      </div>
      {toast.node}
    </div>
  );
}
