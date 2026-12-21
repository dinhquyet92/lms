'use client';
import { Plus, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Modal } from '@/components/ui';

export function NewCourse() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true); setErr(null);
    try { const r = await api<{ id: string }>('/admin/courses', { body: { title } }); router.push(`/courses/${r.id}`); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  };
  const [imp, setImp] = useState<any>(null);
  const importCc = async (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData(); fd.append('file', f, f.name);
    setBusy(true); setErr(null);
    try { setImp(await api('/admin/courses/import-cc', { form: fd })); }
    catch (e: any) { setImp({ error: e.message }); } finally { setBusy(false); }
  };
  return (
    <>
      <label className="btn btn-secondary" style={{ cursor: busy ? 'wait' : 'pointer' }}><Upload size={18} />{busy ? 'Đang nhập…' : 'Nhập Common Cartridge'}
        <input type="file" hidden accept=".imscc,.zip" disabled={busy} onChange={(e) => { importCc(e.target.files?.[0]); e.target.value = ''; }} /></label>
      <button className="btn" onClick={() => setOpen(true)}><Plus size={18} />Tạo khóa học</button>
      <Modal open={!!imp} onClose={() => setImp(null)} title={imp?.error ? 'Không nhập được gói' : 'Đã nhập khóa học'}
        foot={imp?.id ? <><button className="btn btn-ghost" onClick={() => setImp(null)}>Đóng</button><button className="btn" onClick={() => router.push(`/courses/${imp.id}`)}>Mở khóa vừa nhập</button></> : <button className="btn" onClick={() => setImp(null)}>Đóng</button>}>
        {imp?.error ? <div className="notice notice-bad">{imp.error}</div> : imp && <>
          <p>Đã tạo bản nháp <b>{imp.title}</b>: {imp.sections} chương, {imp.lessons} bài, {imp.questions} câu hỏi.</p>
          {imp.skipped.length > 0 && <div className="notice notice-warn" style={{ marginTop: 12 }}><div><b>Phần chưa nhập được:</b><ul style={{ margin: '6px 0 0 18px' }}>{imp.skipped.slice(0, 12).map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div></div>}
          <p className="small muted" style={{ marginTop: 12 }}>Kiểm tra nội dung, đặt giá rồi xuất bản. Nhận gói Common Cartridge 1.0 đến 1.3 xuất từ Moodle, Canvas, Blackboard.</p>
        </>}
      </Modal>
      <Modal open={open} onClose={() => setOpen(false)} title="Tạo khóa học mới"
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn" disabled={busy || title.trim().length < 3} onClick={create}>Tạo và soạn nội dung</button></>}>
        {err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="field"><label className="label" htmlFor="t">Tên khóa học</label><input id="t" className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ví dụ: Docker cho lập trình viên" /></div>
        <p className="small muted">Khóa học mới ở trạng thái nháp. Bạn soạn chương, bài, đặt giá rồi xuất bản khi sẵn sàng.</p>
      </Modal>
    </>
  );
}
