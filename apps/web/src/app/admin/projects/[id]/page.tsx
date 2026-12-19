'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, date, dateTime } from '@/lib/api';
import { useMe } from '@/lib/me';
import { Bar, ErrorBox, Loading, ModeBadge } from '@/components/ui';

const VIA: Record<string, string> = { excel: 'File Excel', invite: 'Lời mời', code: 'Mã kích hoạt' };
const MS: Record<string, [string, string]> = { ACTIVE: ['Đang học', 'ok'], INVITED: ['Đã mời', 'warn'], REMOVED: ['Đã gỡ', 'bad'] };

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const { me } = useMe();
  const isAdmin = me?.role === 'ADMIN';
  const [p, setP] = useState<any>(null);
  const [rep, setRep] = useState<any>(null);
  const [tab, setTab] = useState('report');
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [imp, setImp] = useState<any>(null);
  const [emails, setEmails] = useState('');
  const [count, setCount] = useState(5);
  const [codes, setCodes] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    const [d, r] = await Promise.all([api(`/admin/projects/${id}`), api(`/admin/projects/${id}/report`)]);
    setP(d); setRep(r);
  }, [id]);
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [load]);

  const run = async (fn: () => Promise<void>) => { setErr(null); setMsg(null); try { await fn(); await load(); } catch (e: any) { setErr(e.message); } };
  const doImport = () => run(async () => { const fd = new FormData(); fd.append('file', file!); setImp(await api(`/admin/projects/${id}/import`, { form: fd })); });
  const doInvite = () => run(async () => { const r = await api(`/admin/projects/${id}/invite`, { body: { emails: emails.split(/[\s,;]+/).filter(Boolean) } }); setMsg(`Đã gửi ${r.sent} lời mời. Xem trong Hộp thư mô phỏng.`); setEmails(''); });
  const doCodes = () => run(async () => { const r = await api(`/admin/projects/${id}/codes`, { body: { count } }); setCodes(r.codes); });
  const remove = (m: any) => run(async () => { await api(`/admin/projects/${id}/members/${m.id}/remove`, { method: 'POST' }); setMsg(`Đã gỡ ${m.email} và thu hồi quyền học trong dự án.`); });
  const setPaid = (paid: boolean) => run(async () => { await api(`/admin/projects/${id}/contract-paid`, { method: 'PATCH', body: { paid } }); });
  const downloadCodes = () => {
    const blob = new Blob([`Mã kích hoạt,Dự án\n${codes!.map((c) => `${c},${p.name}`).join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ma-kich-hoat.csv'; a.click();
  };

  if (err && !p) return <ErrorBox error={err} />;
  if (!p || !rep) return <Loading />;
  const tabs: [string, string][] = [['report', 'Báo cáo tiến độ'], ['members', `Người học (${p.members.length})`]];
  if (isAdmin) tabs.push(['add', 'Thêm người học'], ['codes', `Mã kích hoạt (${p.codes.used}/${p.codes.total})`]);
  return (
    <>
      <Link href="/admin/projects" className="small">← Dự án</Link>
      <div className="spread" style={{ margin: '6px 0 16px' }}>
        <div><h1>{p.name}</h1><p className="muted">{p.org} · Hợp đồng {p.contractNo}</p></div>
        <span className={`badge ${p.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{p.status === 'ACTIVE' ? 'Đang chạy' : 'Hết hạn'}</span>
      </div>
      <div className="grid g4" style={{ marginBottom: 18 }}>
        <div className="stat"><span className="muted small">Suất đã dùng</span><b>{p.used}/{p.seats}</b><Bar pct={(p.used / p.seats) * 100} /></div>
        <div className="stat"><span className="muted small">Thời hạn</span><b style={{ fontSize: 17 }}>{date(p.startsAt)} – {date(p.endsAt)}</b><span className="hint">Hết hạn thì quyền học tự thu hồi</span></div>
        <div className="stat"><span className="muted small">Hoàn thành tất cả</span><b>{rep.summary.completedAll}/{rep.summary.learners}</b></div>
        <div className="stat"><span className="muted small">Thanh toán hợp đồng (ngoài hệ thống)</span>
          <b style={{ fontSize: 17, color: p.contractPaid ? 'var(--ok)' : 'var(--warn)' }}>{p.contractPaid ? 'Đã thanh toán' : 'Chưa thanh toán'}</b>
          {isAdmin && <button className="btn gray sm" style={{ marginTop: 6 }} onClick={() => setPaid(!p.contractPaid)}>{p.contractPaid ? 'Đánh dấu chưa trả' : 'Đánh dấu đã trả'}</button>}</div>
      </div>
      <div className="row" style={{ marginBottom: 12 }}>{p.courses.map((c: any) => <span key={c.id} className="badge" style={{ padding: '4px 10px' }}>{c.title} <ModeBadge mode={c.accessMode} /></span>)}</div>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      <ErrorBox error={err} />
      {msg && <div className="alert ok">{msg}</div>}

      {tab === 'report' && (
        <div className="card">
          <div className="spread" style={{ marginBottom: 12 }}>
            <span className="muted small">{rep.summary.learners} người học · {rep.summary.notStarted} người chưa bắt đầu</span>
            <a className="btn gray sm" href={`/api/admin/projects/${id}/report.xlsx`}>Xuất Excel</a>
          </div>
          <table>
            <thead><tr><th>Người học</th>{rep.courses.map((c: any) => <th key={c.id}>{c.title}<br /><span style={{ textTransform: 'none' }}>TB {c.avgPercent}% · {c.completedCount} xong</span></th>)}<th>Xong hết</th></tr></thead>
            <tbody>{rep.rows.map((r: any) => (
              <tr key={r.email}>
                <td>{r.fullName || r.email}<br /><span className="muted small">{r.email} · {VIA[r.joinedVia]}</span></td>
                {r.perCourse.map((v: number, i: number) => <td key={i} style={{ minWidth: 140 }}><div className="pct-cell"><Bar pct={v} /><span className="small">{v}%</span></div></td>)}
                <td>{r.completedAll ? <span className="badge ok">Có</span> : <span className="badge">Chưa</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {tab === 'members' && (
        <div className="card">
          <table>
            <thead><tr><th>Email</th><th>Họ tên</th><th>Tham gia qua</th><th>Trạng thái</th><th>Kích hoạt</th>{isAdmin && <th />}</tr></thead>
            <tbody>{p.members.map((m: any) => (
              <tr key={m.id}><td>{m.email}</td><td>{m.fullName}</td><td>{VIA[m.joinedVia]}</td>
                <td><span className={`badge ${MS[m.status][1]}`}>{MS[m.status][0]}</span></td><td className="small">{dateTime(m.activatedAt)}</td>
                {isAdmin && <td>{m.status !== 'REMOVED' && <button className="btn danger sm" onClick={() => remove(m)}>Gỡ</button>}</td>}</tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {tab === 'add' && (
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className="card">
            <h2>Nhập file Excel</h2>
            <p className="sub small">Cột A là Email, cột B là Họ tên, dòng 1 là tiêu đề. Người chưa có tài khoản sẽ nhận email đặt mật khẩu. Mỗi người trừ một suất.</p>
            <a href="/api/admin/projects-template.xlsx" className="small">Tải file mẫu</a>
            <div className="field" style={{ marginTop: 12 }}><input type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
            <button className="btn" disabled={!file} onClick={doImport}>Nhập danh sách</button>
            {imp && (
              <div className="alert info" style={{ marginTop: 14 }}>
                Đã thêm {imp.added} người ({imp.newAccounts} tài khoản mới), {imp.alreadyMember} người đã có trong dự án, còn {imp.seatsLeft} suất.
                {imp.errors.length > 0 && <ul style={{ margin: '8px 0 0' }}>{imp.errors.map((e: any) => <li key={e.row}>Dòng {e.row} ({e.email}): {e.reason}</li>)}</ul>}
              </div>
            )}
          </div>
          <div className="card">
            <h2>Mời qua email</h2>
            <p className="sub small">Người được mời bấm link trong email, đăng nhập đúng email đó và nhận lời mời. Suất chỉ bị trừ khi họ nhận.</p>
            <div className="field"><textarea rows={5} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={'a@congty.vn\nb@congty.vn'} /></div>
            <button className="btn" disabled={!emails.trim()} onClick={doInvite}>Gửi lời mời</button>
          </div>
        </div>
      )}

      {tab === 'codes' && (
        <div className="card">
          <h2>Mã kích hoạt</h2>
          <p className="sub small">Sinh mã để đơn vị tự phát cho nhân viên. Mỗi mã 16 ký tự ngẫu nhiên, dùng một lần, trừ một suất. Hệ thống chỉ lưu bản băm, nên danh sách mã chỉ hiện một lần ngay sau khi sinh.</p>
          <div className="row" style={{ marginBottom: 14 }}>
            <input type="number" min={1} max={1000} value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ width: 110 }} />
            <button className="btn" onClick={doCodes}>Sinh mã</button>
          </div>
          {codes && (
            <>
              <div className="alert warn">Lưu hoặc tải danh sách này ngay. Sau khi rời trang sẽ không xem lại được.</div>
              <div className="codes">{codes.map((c) => <div key={c}>{c}</div>)}</div>
              <button className="btn gray sm" style={{ marginTop: 10 }} onClick={downloadCodes}>Tải file CSV</button>
            </>
          )}
          <h3 style={{ marginTop: 20 }}>Mã đã sinh ({p.codes.used} đã dùng / {p.codes.total})</h3>
          <table><thead><tr><th>Mã (4 ký tự cuối)</th><th>Sinh lúc</th><th>Trạng thái</th></tr></thead>
            <tbody>{p.codes.list.map((c: any) => <tr key={c.id}><td style={{ fontFamily: 'monospace' }}>••••-••••-••••-{c.hint}</td><td className="small">{dateTime(c.createdAt)}</td>
              <td>{c.usedAt ? <span className="badge">Đã dùng {date(c.usedAt)}</span> : <span className="badge ok">Chưa dùng</span>}</td></tr>)}</tbody></table>
        </div>
      )}
    </>
  );
}
