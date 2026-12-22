'use client';
import { Pencil, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { vnd } from '@lms/ui/format';
import { api } from '@/lib/api';
import { Modal } from '@/components/ui';

const slugify = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

export function BundleEditor({ courses, bundle }: { courses: { slug: string; title: string; priceVnd: number }[]; bundle?: any }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const init = () => ({
    title: bundle?.title ?? '', slug: bundle?.slug ?? '', summary: bundle?.summary ?? '', priceVnd: bundle ? String(bundle.priceVnd) : '',
    courseSlugs: (bundle?.courses ?? []).map((c: any) => c.slug) as string[], published: bundle?.published ?? false,
  });
  const [f, setF] = useState(init);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = f.courseSlugs.reduce((a, s) => a + (courses.find((c) => c.slug === s)?.priceVnd ?? 0), 0);
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { title: f.title, summary: f.summary, priceVnd: Number(f.priceVnd || 0), courseSlugs: f.courseSlugs, published: f.published };
    try {
      if (bundle) await api(`/admin/bundles/${bundle.id}`, { method: 'PATCH', body });
      else await api('/admin/bundles', { body: { ...body, slug: f.slug } });
      setOpen(false); router.refresh();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <>
      {bundle
        ? <button className="btn btn-secondary btn-sm" onClick={() => { setF(init()); setOpen(true); }}><Pencil size={14} />Sửa</button>
        : <button className="btn" onClick={() => { setF(init()); setOpen(true); }}><Plus size={18} />Tạo combo</button>}
      <Modal open={open} onClose={() => setOpen(false)} title={bundle ? `Sửa ${bundle.title}` : 'Tạo combo'}
        foot={<><button className="btn btn-ghost" onClick={() => setOpen(false)}>Hủy</button><button className="btn" disabled={busy} onClick={save}>{bundle ? 'Lưu' : 'Tạo combo'}</button></>}>
        {err && <div className="notice notice-bad" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="field"><label className="label" htmlFor="bt">Tên combo</label><input id="bt" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value, slug: bundle ? f.slug : slugify(e.target.value) })} /></div>
        {!bundle && <div className="field"><label className="label" htmlFor="bs">Đường dẫn</label><input id="bs" className="input mono" value={f.slug} onChange={(e) => setF({ ...f, slug: slugify(e.target.value) })} /><div className="hint">Trang combo: /combo/{f.slug || '...'}</div></div>}
        <div className="field"><label className="label" htmlFor="bm">Mô tả ngắn</label><textarea id="bm" className="input" rows={2} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></div>
        <div className="field"><span className="label">Khóa trong combo (từ 2 khóa, chỉ khóa bán lẻ)</span>
          <div className="stack" style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 6, padding: 10 }}>
            {courses.map((c) => (
              <label key={c.slug} className="check"><input type="checkbox" checked={f.courseSlugs.includes(c.slug)} onChange={(e) => setF({ ...f, courseSlugs: e.target.checked ? [...f.courseSlugs, c.slug] : f.courseSlugs.filter((x) => x !== c.slug) })} /><span>{c.title} <span className="tiny muted">{vnd(c.priceVnd)}</span></span></label>
            ))}
          </div></div>
        <div className="field"><label className="label" htmlFor="bp">Giá combo (đồng)</label><input id="bp" className="input num" inputMode="numeric" value={f.priceVnd} onChange={(e) => setF({ ...f, priceVnd: e.target.value.replace(/\D/g, '') })} />
          <div className="hint">Mua lẻ {vnd(list)}{Number(f.priceVnd) > 0 && list > 0 ? `, combo ${Number(f.priceVnd) < list ? `rẻ hơn ${vnd(list - Number(f.priceVnd))}` : 'không rẻ hơn mua lẻ'}` : ''}</div></div>
        <label className="check"><input type="checkbox" checked={f.published} onChange={(e) => setF({ ...f, published: e.target.checked })} /><span>Mở bán (hiện trên trang chủ, trang khóa học và trang combo)</span></label>
      </Modal>
    </>
  );
}
