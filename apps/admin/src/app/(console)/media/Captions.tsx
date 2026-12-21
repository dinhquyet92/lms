'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Captions as CcIcon, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';

const LANGS: [string, string][] = [['vi', 'Tiếng Việt'], ['en', 'English'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['fr', 'Français']];

/** Phụ đề của một video: thêm (WebVTT hoặc SRT), đặt mặc định, xóa. Có hiệu lực ngay cho mọi bài gắn video. */
export function Captions({ asset }: { asset: any }) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [lang, setLang] = useState('vi');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const caps: any[] = asset.captions ?? [];
  const upload = async (f: File) => {
    setBusy(true); setMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('lang', lang);
      fd.append('label', LANGS.find(([k]) => k === lang)?.[1] ?? lang);
      await api(`/admin/media/${asset.id}/captions`, { form: fd });
      setMsg('Đã thêm phụ đề');
      router.refresh();
    } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  };
  const remove = async (c: any) => {
    if (!window.confirm(`Xóa phụ đề ${c.label}?`)) return;
    setBusy(true);
    try { await api(`/admin/media/${asset.id}/captions/${c.id}`, { method: 'DELETE' }); router.refresh(); } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  };
  if (asset.status !== 'READY') return null;
  return (
    <div>
      {caps.length ? (
        <ul className="res-list">
          {caps.map((c) => (
            <li key={c.id}><CcIcon size={15} aria-hidden="true" /><span className="grow small">{c.label}{c.isDefault ? ' (mặc định)' : ''} · {c.cueCount} câu</span>
              <button className="icon-btn" style={{ width: 26, height: 26 }} title="Xóa phụ đề" aria-label={`Xóa phụ đề ${c.label}`} disabled={busy} onClick={() => void remove(c)}><Trash2 size={14} /></button></li>
          ))}
        </ul>
      ) : <span className="tag tag-warn">Chưa có phụ đề</span>}
      <div className="cap-form">
        <select className="input input-sm" style={{ width: 'auto' }} value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Ngôn ngữ phụ đề">
          {LANGS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input ref={ref} type="file" accept=".vtt,.srt,text/vtt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Đang tải...' : 'Thêm phụ đề .vtt/.srt'}</button>
      </div>
      {msg && <div className="tiny" role="status" style={{ marginTop: 4 }}>{msg}</div>}
    </div>
  );
}
