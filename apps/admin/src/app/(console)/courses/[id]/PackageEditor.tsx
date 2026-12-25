'use client';
import { useEffect, useState } from 'react';
import { ExternalLink, Upload } from 'lucide-react';
import { dateTime } from '@lms/ui/format';
import { api } from '@/lib/api';
import { LibrarySearch } from './LessonLibrary';

const STD: Record<string, string> = { SCORM12: 'SCORM 1.2', SCORM2004: 'SCORM 2004', CMI5: 'cmi5' };
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** Bài gói nội dung: tải gói SCORM 1.2, SCORM 2004 hoặc cmi5 (.zip), xem thử, cách tính điểm. */
export function PackageEditor({ lesson, call, busy, toast }: any) {
  const [info, setInfo] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [fromLib, setFromLib] = useState(false);
  const [graded, setGraded] = useState<boolean>(!!lesson.packageGraded);
  const [pass, setPass] = useState(String(lesson.packagePassPercent ?? 80));
  const show = toast.show;
  useEffect(() => { api(`/admin/lessons/${lesson.id}/package`).then(setInfo).catch((e) => show(e.message)); }, [lesson.id, lesson.packageId, show]);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData(); fd.append('file', f, f.name);
    setUploading(true);
    try {
      const r: any = await api(`/admin/lessons/${lesson.id}/package`, { form: fd });
      show(`Đã tải gói ${STD[r.standard]}: ${r.title}${r.warnings?.length ? `. Lưu ý: ${r.warnings.join('; ')}` : ''}`);
      setInfo(await api(`/admin/lessons/${lesson.id}/package`));
      await call(`/admin/lessons/${lesson.id}`, 'PATCH', {}, 'Đã gắn gói vào bài');
    } catch (e: any) { show(e.message); } finally { setUploading(false); }
  };
  const p = info?.package;
  return (
    <div className="card">
      <div className="card-head"><h3>Gói nội dung SCORM, cmi5</h3>
        {info?.previewUrl && <a className="btn btn-secondary btn-sm" href={info.previewUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} />Xem thử gói</a>}</div>
      <div className="card-body stack">
        {p ? (
          <dl className="kv">
            <dt>Chuẩn</dt><dd><span className="tag tag-brand">{STD[p.standard]}</span></dd>
            <dt>Tên trong gói</dt><dd>{p.title}</dd>
            <dt>Tệp</dt><dd>{p.filename} · {p.fileCount} tệp · {size(p.sizeBytes)}</dd>
            <dt>Trang mở đầu</dt><dd className="small">{p.launch}</dd>
            {p.standard === 'CMI5' && <><dt>Điều kiện xong</dt><dd>{p.moveOn}{p.masteryScore !== null ? `, điểm đạt ${Math.round(p.masteryScore * 100)}%` : ''}</dd></>}
            <dt>Tải lên lúc</dt><dd>{dateTime(p.createdAt)}</dd>
          </dl>
        ) : <div className="notice notice-warn">Bài chưa có gói. Tải tệp .zip xuất từ Articulate Storyline, iSpring, Adobe Captivate, H5P hay công cụ soạn khác.</div>}
        <div className="row">
          <label className="btn btn-secondary" style={{ cursor: uploading ? 'wait' : 'pointer' }}><Upload size={16} />{uploading ? 'Đang tải và kiểm tra gói…' : p ? 'Thay gói khác' : 'Tải gói .zip'}
            <input type="file" hidden accept=".zip,application/zip" disabled={uploading} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <span className="small muted">Nhận SCORM 1.2, SCORM 2004 (có imsmanifest.xml) và cmi5 (có cmi5.xml), tối đa 500 MB. Thay gói chỉ áp dụng từ lần xuất bản sau.</span>
        </div>
        <div>
          <button className="btn btn-text btn-sm" aria-expanded={fromLib} onClick={() => setFromLib(!fromLib)}>{fromLib ? 'Đóng' : 'Nhập gói từ thư viện số'}</button>
          {fromLib && <div style={{ marginTop: 8 }}>
            <p className="small muted" style={{ marginBottom: 8 }}>Tìm tài liệu có tệp .zip mở công khai (đúng một tệp .zip). LMS tải về và kiểm tra như gói tải lên.</p>
            <LibrarySearch busy={uploading} pickLabel="Nhập làm gói của bài" onPick={async (itemId) => {
              setUploading(true);
              try {
                const r: any = await api(`/admin/lessons/${lesson.id}/package-from-library`, { body: { itemId } });
                show(`Đã nhập gói ${STD[r.standard]}: ${r.title}${r.warnings?.length ? `. Lưu ý: ${r.warnings.join('; ')}` : ''}`);
                setInfo(await api(`/admin/lessons/${lesson.id}/package`));
                await call(`/admin/lessons/${lesson.id}`, 'PATCH', {}, 'Đã gắn gói vào bài');
                setFromLib(false);
                return true;
              } catch (e: any) { show(e.message); return false; } finally { setUploading(false); }
            }} />
          </div>}
        </div>
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '4px 0' }} />
        <label className="check"><input type="checkbox" checked={graded} onChange={(e) => setGraded(e.target.checked)} /> Tính điểm bài này vào sổ điểm</label>
        <div className="field" style={{ margin: 0 }}><label className="label" htmlFor="pp">Điểm đạt (%) khi gói chỉ báo điểm, không báo đạt hay chưa đạt</label>
          <input id="pp" className="input num" style={{ maxWidth: 120 }} inputMode="numeric" value={pass} onChange={(e) => setPass(e.target.value.replace(/\D/g, '').slice(0, 3))} /></div>
        <div className="row"><button className="btn" disabled={busy} onClick={() => call(`/admin/lessons/${lesson.id}`, 'PATCH', { packageGraded: graded, packagePassPercent: Math.min(100, Number(pass || 0)) }, 'Đã lưu cách tính điểm')}>Lưu cách tính điểm</button>
          <span className="small muted">Bài hoàn thành khi nội dung báo xong (completed) hoặc đạt (passed).</span></div>
      </div>
    </div>
  );
}
