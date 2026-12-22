'use client';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { MODE_LABEL } from '@lms/ui/format';
import { api } from '@/lib/api';
import { Modal } from '@/components/ui';

export function NewProject({ courses, orgs }: { courses: { id: string; title: string; accessMode: string }[]; orgs: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const inYear = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
  const [f, setF] = useState({ orgId: '', orgName: '', name: '', contractNo: '', seats: '50', startsAt: today, endsAt: inYear, courseIds: [] as string[], note: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const create = async () => {
    setBusy(true); setErr(null);
    const { orgId, orgName, ...rest } = f;
    try { const r = await api<{ id: string }>('/admin/projects', { body: { ...rest, ...(orgId ? { orgId } : { orgName }), seats: Number(f.seats) } }); router.push(`/projects/${r.id}`); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}><Plus size={18} />Tạo dự án</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Tạo dự án đào tạo"
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn" disabled={busy || !f.courseIds.length} onClick={create}>Tạo dự án</button></>}>
        {err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="field"><label className="label">Đơn vị khách hàng</label>
          <select className="input" value={f.orgId} onChange={set('orgId')}>
            <option value="">Đơn vị mới…</option>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          {!f.orgId && <input className="input" style={{ marginTop: 8 }} value={f.orgName} onChange={set('orgName')} placeholder="Tên đơn vị mới, ví dụ Công ty CP ABC" />}
          <div className="hint">Khách đã có dự án thì chọn trong danh sách, để người học của cùng một khách nằm chung một đơn vị.</div>
        </div>
        <div className="field"><label className="label">Tên dự án</label><input className="input" value={f.name} onChange={set('name')} placeholder="Đào tạo an toàn thông tin 2027" /></div>
        <div className="row">
          <div className="field grow"><label className="label">Số hợp đồng</label><input className="input" value={f.contractNo} onChange={set('contractNo')} /></div>
          <div className="field" style={{ width: 120 }}><label className="label">Số suất</label><input className="input num" inputMode="numeric" value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value.replace(/\D/g, '') })} /></div>
        </div>
        <div className="row">
          <div className="field grow"><label className="label">Bắt đầu</label><input className="input" type="date" value={f.startsAt} onChange={set('startsAt')} /></div>
          <div className="field grow"><label className="label">Kết thúc</label><input className="input" type="date" value={f.endsAt} onChange={set('endsAt')} /></div>
        </div>
        <div className="field"><label className="label">Khóa học trong dự án</label>
          <div className="stack" style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 6, padding: 10 }}>
            {courses.map((c) => (
              <label key={c.id} className="check"><input type="checkbox" checked={f.courseIds.includes(c.id)} onChange={(e) => setF({ ...f, courseIds: e.target.checked ? [...f.courseIds, c.id] : f.courseIds.filter((x) => x !== c.id) })} /><span>{c.title} <span className="tiny muted">{MODE_LABEL[c.accessMode]}</span></span></label>
            ))}
          </div></div>
      </Modal>
    </>
  );
}
