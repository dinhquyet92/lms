'use client';
import { useEffect, useState } from 'react';
import { BookOpen, ExternalLink } from 'lucide-react';
import { api } from '@/lib/api';
import { ACCESS, meta } from './LessonLibrary';

/**
 * Học phần ở thư viện số và gợi ý tài liệu. Thư viện (UniLib) báo khi danh mục học liệu của học phần đổi;
 * LMS chỉ gợi ý, giảng viên chọn bài rồi mới gắn.
 */
export function LibrarySuggestions({ course, call: callApi, busy }: { course: any; call: (path: string, method: string, body?: unknown, done?: string) => Promise<any>; busy: boolean }) {
  const [code, setCode] = useState<string>(course.libraryCourseCode ?? '');
  const [sug, setSug] = useState<any>(null);
  // Mỗi thao tác xong thì tải lại gợi ý (bỏ qua hay gắn đều không đổi dữ liệu khóa ở phía trang)
  const [tick, setTick] = useState(0);
  const call = async (...a: Parameters<typeof callApi>) => { const r = await callApi(...a); setTick((t) => t + 1); return r; };
  const [target, setTarget] = useState<Record<string, string>>({});
  const lessons = course.sections.flatMap((s: any) => s.lessons.map((l: any) => ({ id: l.id, label: `${s.title} › ${l.title}` })));
  // Gắn hay gỡ tài liệu đổi số tài liệu đã gắn: tải lại gợi ý
  const refCount = course.sections.reduce((n: number, sec: any) => n + sec.lessons.reduce((m: number, l: any) => m + (l.libraryRefs?.length ?? 0), 0), 0);
  const saved = (course.libraryCourseCode ?? '') === code.trim();

  useEffect(() => {
    if (!course.libraryCourseCode) { setSug(null); return; }
    let live = true;
    api(`/admin/courses/${course.id}/library/suggestions`).then((r) => live && setSug(r)).catch(() => live && setSug(null));
    return () => { live = false; };
  }, [course.id, course.libraryCourseCode, refCount, tick]);

  return (
    <div className="card card-pad">
      <h3 style={{ marginBottom: 8 }}>Học phần ở thư viện số</h3>
      <p className="small muted" style={{ marginBottom: 12 }}>Nhập mã học phần như thư viện đặt. Khi thư viện đổi danh mục học liệu của học phần, tài liệu mới hiện ở đây để bạn chọn bài gắn vào. LMS không tự gắn.</p>
      <div className="row">
        <input className="input grow" aria-label="Mã học phần ở thư viện" placeholder="Ví dụ: CS101" maxLength={60} value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn btn-secondary" disabled={busy || saved} onClick={() => call(`/admin/courses/${course.id}`, 'PATCH', { libraryCourseCode: code.trim() || null }, 'Đã lưu mã học phần')}>Lưu</button>
      </div>
      {sug?.open && (
        <div style={{ marginTop: 16 }}>
          <div className="spread"><b>Tài liệu mới từ thư viện ({sug.items.length}{sug.more ? `, còn ${sug.more} nữa` : ''})</b>
            <button className="btn btn-text btn-sm" disabled={busy} onClick={() => call(`/admin/courses/${course.id}/library/suggestions/dismiss`, 'POST', {}, 'Đã bỏ qua gợi ý')}>Bỏ qua tất cả</button></div>
          <div className="stack" style={{ marginTop: 8 }}>
            {sug.items.map((it: any) => (
              <div key={it.itemId} className="card card-pad" style={{ padding: 12 }}>
                <div className="row" style={{ alignItems: 'flex-start' }}><BookOpen size={16} aria-hidden style={{ marginTop: 3 }} />
                  <div className="grow"><div className="strong">{it.title}</div>
                    <div className="tiny muted">{meta(it)} {ACCESS[it.access] && <span className={`tag ${ACCESS[it.access][1]}`}>{ACCESS[it.access][0]}</span>}</div>
                    {it.itemUrl && <a className="tiny" href={it.itemUrl} target="_blank" rel="noopener noreferrer">Mở trên thư viện <ExternalLink size={11} aria-hidden /></a>}</div></div>
                <div className="row" style={{ marginTop: 8 }}>
                  <select className="input grow" aria-label={`Bài gắn tài liệu ${it.title}`} value={target[it.itemId] ?? ''} onChange={(e) => setTarget({ ...target, [it.itemId]: e.target.value })}>
                    <option value="">Chọn bài để gắn</option>
                    {lessons.map((l: any) => <option key={l.id} value={l.id}>{l.label}</option>)}
                  </select>
                  <button className="btn btn-secondary" disabled={busy || !target[it.itemId]} onClick={() => call(`/admin/lessons/${target[it.itemId]}/library`, 'POST', { itemId: it.itemId }, 'Đã gắn tài liệu vào bài')}>Gắn</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {sug && !sug.open && course.libraryCourseCode && <p className="small muted" style={{ marginTop: 12 }}>Không có tài liệu mới cần gắn.{sug.attached ? ` ${sug.attached} tài liệu trong danh mục đã có trong khóa.` : ''}</p>}
    </div>
  );
}
