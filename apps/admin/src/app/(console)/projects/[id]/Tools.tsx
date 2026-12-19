'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { api } from '@/lib/api';

export function ImportBox({ id }: { id: string }) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const file = ref.current?.files?.[0];
    if (!file) return;
    const form = new FormData(); form.append('file', file);
    setBusy(true); setErr(null); setRes(null);
    try { setRes(await api(`/admin/projects/${id}/import`, { form })); router.refresh(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="card card-pad">
      <h3>Nhập danh sách từ Excel</h3>
      <p className="small muted" style={{ margin: '4px 0 14px' }}>Cột A là email, cột B là họ tên. <a href="/api/admin/projects-template.xlsx">Tải file mẫu</a></p>
      <input ref={ref} type="file" accept=".xlsx" className="small" />
      <div style={{ marginTop: 12 }}><button className="btn btn-sm" disabled={busy} onClick={go}>Nhập danh sách</button></div>
      {err && <div className="notice notice-bad" style={{ marginTop: 12 }}>{err}</div>}
      {res && (
        <div className="notice notice-ok" style={{ marginTop: 12 }}>
          Đã thêm {res.added} người ({res.newAccounts} tài khoản mới), {res.alreadyMember} người đã có trong dự án. Còn {res.seatsLeft} suất.
          {res.errors.length > 0 && <ul style={{ marginTop: 6, paddingLeft: 18 }}>{res.errors.map((e: any) => <li key={e.row}>Dòng {e.row} ({e.email}): {e.reason}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

export function InviteBox({ id }: { id: string }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<[string, string] | null>(null);
  const [busy, setBusy] = useState(false);
  const emails = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  const go = async () => {
    setBusy(true); setMsg(null);
    try { const r: any = await api(`/admin/projects/${id}/invite`, { body: { emails } }); setMsg(['ok', `Đã gửi ${r.sent ?? emails.length} lời mời. Email nằm trong hộp thư mô phỏng.`]); setText(''); router.refresh(); }
    catch (e: any) { setMsg(['bad', e.message]); } finally { setBusy(false); }
  };
  return (
    <div className="card card-pad">
      <h3>Gửi lời mời qua email</h3>
      <p className="small muted" style={{ margin: '4px 0 14px' }}>Mỗi dòng một email, hoặc ngăn cách bằng dấu phẩy.</p>
      <textarea className="input textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="ten.nhanvien@abc.vn" />
      <div style={{ marginTop: 12 }}><button className="btn btn-sm" disabled={busy || !emails.length} onClick={go}>Gửi {emails.length || ''} lời mời</button></div>
      {msg && <div className={`notice notice-${msg[0]}`} style={{ marginTop: 12 }}>{msg[1]}</div>}
    </div>
  );
}

export function CodesBox({ id }: { id: string }) {
  const router = useRouter();
  const [n, setN] = useState('10');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try { const r: any = await api(`/admin/projects/${id}/codes`, { body: { count: Number(n) } }); setCodes(r.codes); router.refresh(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const download = () => {
    const blob = new Blob([`ma_kich_hoat\n${codes!.join('\n')}\n`], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ma-kich-hoat.csv'; a.click();
  };
  return (
    <div className="card card-pad">
      <h3>Sinh mã kích hoạt</h3>
      <p className="small muted" style={{ margin: '4px 0 14px' }}>Hệ thống chỉ lưu mã đã băm, nên mã chỉ hiện một lần ngay dưới đây.</p>
      <div className="row"><input className="input input-sm num" style={{ width: 100 }} inputMode="numeric" value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, ''))} /><button className="btn btn-sm" disabled={busy || !Number(n)} onClick={go}>Sinh mã</button></div>
      {err && <div className="notice notice-bad" style={{ marginTop: 12 }}>{err}</div>}
      {codes && <div style={{ marginTop: 12 }}><div className="codes">{codes.map((c) => <div key={c}>{c}</div>)}</div><button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={download}>Tải danh sách mã (CSV)</button></div>}
    </div>
  );
}
