'use client';
import { Plus } from 'lucide-react';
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
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}><Plus size={18} />Tạo khóa học</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Tạo khóa học mới"
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn" disabled={busy || title.trim().length < 3} onClick={create}>Tạo và soạn nội dung</button></>}>
        {err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="field"><label className="label" htmlFor="t">Tên khóa học</label><input id="t" className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ví dụ: Docker cho lập trình viên" /></div>
        <p className="small muted">Khóa học mới ở trạng thái nháp. Bạn soạn chương, bài, đặt giá rồi xuất bản khi sẵn sàng.</p>
      </Modal>
    </>
  );
}
