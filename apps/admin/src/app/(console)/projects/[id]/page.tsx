import { date, dateTime } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { ActionButton } from '@/components/ui';
import { CodesBox, ImportBox, InviteBox } from './Tools';

export const metadata = { title: 'Dự án đào tạo' };
const VIA: Record<string, string> = { import: 'Nhập Excel', invite: 'Lời mời', code: 'Mã kích hoạt' };
const MS: Record<string, [string, string]> = { ACTIVE: ['Đang học', 'ok'], INVITED: ['Đã mời', 'warn'], REMOVED: ['Đã gỡ', ''] };

export default async function Project({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const tab = (await searchParams).tab ?? 'report';
  const me = (await getMe())!;
  const admin = me.role === 'ADMIN';
  const [p, r] = await Promise.all([serverApi(`/admin/projects/${id}`), serverApi(`/admin/projects/${id}/report`)]);
  return (
    <div className="page">
      <PageHead title={p.name} back={['/projects', 'Dự án đào tạo']} sub={`${p.org} · hợp đồng ${p.contractNo} · ${date(p.startsAt)} đến ${date(p.endsAt)}`}
        actions={<a className="btn btn-secondary" href={`/api/admin/projects/${id}/report.xlsx`}>Tải báo cáo Excel</a>} />
      <div className="kpis">
        <div className="kpi"><span title="Tính cả người đã kích hoạt rồi bị gỡ: gỡ người không trả lại suất">Suất đã dùng (kể cả người đã gỡ)</span><b>{p.used}<span className="muted" style={{ fontSize: 16 }}> / {p.seats}</span></b><div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${Math.min(100, (p.used / p.seats) * 100)}%` }} /></div></div>
        <div className="kpi"><span>Hoàn thành tất cả khóa</span><b>{r.summary.completedAll}</b><small>trên {r.summary.learners} người học</small></div>
        <div className="kpi"><span>Chưa bắt đầu</span><b>{r.summary.notStarted}</b><small>người học</small></div>
        <div className="kpi"><span>Hợp đồng</span><b style={{ fontSize: 18, marginTop: 10 }}>{p.contractPaid ? 'Đã thanh toán' : 'Chưa thanh toán'}</b>
          {admin && <div style={{ marginTop: 6 }}><ActionButton path={`/admin/projects/${id}/contract-paid`} method="PATCH" body={{ paid: !p.contractPaid }} className="btn btn-text btn-sm" label={p.contractPaid ? 'Đánh dấu chưa thanh toán' : 'Đánh dấu đã thanh toán'} /></div>}</div>
      </div>
      <div className="tabs" style={{ marginBottom: 16 }}>
        <a className={tab === 'report' ? 'on' : ''} href={`?tab=report`}>Tiến độ học</a>
        <a className={tab === 'members' ? 'on' : ''} href={`?tab=members`}>Người học ({p.members.filter((m: any) => m.status !== 'REMOVED').length})</a>
        {admin && <a className={tab === 'add' ? 'on' : ''} href={`?tab=add`}>Thêm người học</a>}
      </div>

      {tab === 'report' && (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Người học</th>{r.courses.map((c: any) => <th key={c.id} className="right">{c.title}<div className="tiny" style={{ fontWeight: 400 }}>TB {c.avgPercent}% · {c.completedCount} xong</div></th>)}<th>Kết quả</th></tr></thead>
            <tbody>
              {r.rows.map((x: any) => (
                <tr key={x.email}>
                  <td>{x.fullName || x.email}<div className="tiny muted">{x.email}</div></td>
                  {x.perCourse.map((v: number, i: number) => <td key={i} className="right" style={{ minWidth: 130 }}><div className="small num">{v}%</div><div className={`bar${v === 100 ? ' bar-ok' : ''}`} style={{ marginTop: 4 }}><i style={{ width: `${v}%` }} /></div></td>)}
                  <td>{x.completedAll ? <span className="tag tag-ok">Hoàn thành</span> : x.perCourse.every((v: number) => v === 0) ? <span className="tag">Chưa bắt đầu</span> : <span className="tag tag-brand">Đang học</span>}</td>
                </tr>
              ))}
              {!r.rows.length && <tr><td colSpan={r.courses.length + 2} className="empty">Chưa có người học nào kích hoạt.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'members' && (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Người học</th><th>Vào dự án bằng</th><th>Trạng thái</th><th>Kích hoạt lúc</th>{admin && <th />}</tr></thead>
            <tbody>
              {p.members.map((m: any) => (
                <tr key={m.id}>
                  <td>{m.fullName || <span className="muted">Chưa có tên</span>}<div className="tiny muted">{m.email}</div></td>
                  <td className="small">{VIA[m.joinedVia] ?? m.joinedVia}</td>
                  <td><span className={`tag${MS[m.status][1] ? ` tag-${MS[m.status][1]}` : ''}`}>{MS[m.status][0]}</span></td>
                  <td className="small muted">{dateTime(m.activatedAt)}</td>
                  {admin && <td className="right">{m.status !== 'REMOVED' && <ActionButton path={`/admin/projects/${id}/members/${m.id}/remove`} className="btn btn-ghost btn-sm" label="Gỡ khỏi dự án" confirmText={`Gỡ ${m.email} khỏi dự án? Người này mất quyền học các khóa của dự án và suất được trả lại.`} done="Đã gỡ, suất đã được trả lại" />}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="card-body small muted">Mã kích hoạt: đã sinh {p.codes.total}, đã dùng {p.codes.used}.</div>
        </div>
      )}

      {tab === 'add' && admin && (
        <div className="grid-half">
          <ImportBox id={id} />
          <InviteBox id={id} />
          <CodesBox id={id} />
          <div className="card card-pad small sub stack">
            <h3>Ba cách đưa người học vào dự án</h3>
            <p><b>Nhập Excel:</b> tạo tài khoản và cấp quyền ngay, mỗi người nhận email đặt mật khẩu.</p>
            <p><b>Lời mời:</b> gửi liên kết mời, người học tự đăng nhập hoặc tạo tài khoản rồi nhận.</p>
            <p><b>Mã kích hoạt:</b> phát mã cho nhân viên tự nhập, mỗi mã dùng một lần. Mã chỉ hiện một lần lúc sinh.</p>
            <p>Mọi cách đều trừ vào số suất. Hết suất thì hệ thống từ chối.</p>
          </div>
        </div>
      )}
    </div>
  );
}
