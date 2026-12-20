'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ExternalLink, FileText, ListChecks, Plus, PlayCircle, Trash2 } from 'lucide-react';
import { clock, dateTime, MODE_LABEL } from '@lms/ui/format';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';
import { QuizEditor } from './QuizEditor';

const KIND_ICON: Record<string, any> = { VIDEO: PlayCircle, TEXT: FileText, QUIZ: ListChecks };
const KIND_LABEL: Record<string, string> = { VIDEO: 'Video', TEXT: 'Bài đọc', QUIZ: 'Bài kiểm tra' };

export function Editor({ course, media, siteUrl, tab, lessonId, staff = null }: { course: any; media: any[]; siteUrl: string; tab: string; lessonId: string | null; staff?: any[] | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const lessons = course.sections.flatMap((s: any) => s.lessons);
  const current = lessons.find((l: any) => l.id === lessonId) ?? lessons[0] ?? null;
  const url = (t: string, l?: string) => `/courses/${course.id}?tab=${t}${l ? `&lesson=${l}` : ''}`;

  const call = async (path: string, method: string, body?: unknown, done = 'Đã lưu bản nháp') => {
    setBusy(true);
    try { const r = await api(path, { method, body: body ?? {} }); toast.show(done); router.refresh(); return r; }
    catch (e: any) { toast.show(e.message); return null; }
    finally { setBusy(false); }
  };
  const publish = async () => {
    if (!window.confirm('Xuất bản phiên bản mới? Học viên đang học sẽ thấy nội dung mới, tiến độ của họ được giữ nguyên.')) return;
    const r: any = await call(`/admin/courses/${course.id}/publish`, 'POST', {}, 'Đã xuất bản');
    if (r) toast.show(`Đã xuất bản phiên bản ${r.version}`);
  };
  const live = course.status === 'PUBLISHED';

  return (
    <div className="page" style={{ maxWidth: 1320 }}>
      <Link className="back" href="/courses"><ChevronLeft size={16} />Khóa học</Link>
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <h1>{course.title}</h1>
          <p className="row-sm" style={{ marginTop: 8 }}>
            {live ? <span className="tag tag-ok">Đang bán · phiên bản {course.versions[0]?.number}</span> : <span className="tag">Bản nháp, chưa bán</span>}
            {course.hasDraftChanges && <span className="tag tag-warn">Có thay đổi chưa xuất bản</span>}
            <span className="small muted">{MODE_LABEL[course.accessMode]} · {lessons.length} bài · {course.enrollments} học viên</span>
          </p>
        </div>
        <div className="row">
          {live && <a className="btn btn-secondary" href={`${siteUrl}/courses/${course.slug}`} target="_blank" rel="noreferrer"><ExternalLink size={16} />Xem trang bán</a>}
          {live && <button className="btn btn-ghost" disabled={busy} onClick={() => window.confirm('Ngừng bán khóa học? Học viên đã có quyền vẫn học được.') && call(`/admin/courses/${course.id}/unpublish`, 'POST', {}, 'Đã ngừng bán')}>Ngừng bán</button>}
          <button className="btn" disabled={busy || (live && !course.hasDraftChanges)} onClick={publish}>{live ? 'Xuất bản thay đổi' : 'Xuất bản khóa học'}</button>
        </div>
      </div>
      <div className="tabs" style={{ marginBottom: 20 }}>
        <Link className={tab === 'content' ? 'on' : ''} href={url('content')}>Nội dung</Link>
        <Link className={tab === 'info' ? 'on' : ''} href={url('info')}>Thông tin và giá</Link>
        <Link className={tab === 'versions' ? 'on' : ''} href={url('versions')}>Phiên bản ({course.versions.length})</Link>
      </div>

      {tab === 'content' && (
        <div className="editor">
          <Outline course={course} current={current} busy={busy} call={call} url={url} />
          {current ? <LessonPane key={current.id} lesson={current} media={media} call={call} busy={busy} /> : <div className="card empty"><h4>Chưa có bài học</h4>Thêm bài học đầu tiên ở cột bên trái.</div>}
        </div>
      )}
      {tab === 'info' && <InfoForm course={course} call={call} busy={busy} staff={staff} />}
      {tab === 'versions' && (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Phiên bản</th><th>Xuất bản lúc</th><th className="right">Số bài</th><th className="right">Thời lượng</th><th /></tr></thead>
            <tbody>
              {course.versions.map((v: any) => (
                <tr key={v.id}><td className="strong">Phiên bản {v.number}</td><td>{dateTime(v.publishedAt)}</td><td className="right num">{v.lessonCount}</td><td className="right num">{Math.round(v.totalSec / 60)} phút</td>
                  <td>{v.id === course.publishedVersionId && <span className="tag tag-ok">Đang bán</span>}</td></tr>
              ))}
              {!course.versions.length && <tr><td colSpan={5} className="muted">Chưa xuất bản lần nào.</td></tr>}
            </tbody>
          </table>
          <p className="small muted card-body">Mỗi lần xuất bản tạo một phiên bản không đổi. Học viên luôn học phiên bản mới nhất; tiến độ giữ theo bài học nên không mất khi cập nhật nội dung.</p>
        </div>
      )}
      {toast.node}
    </div>
  );
}

function Outline({ course, current, busy, call, url }: any) {
  const router = useRouter();
  const [newSec, setNewSec] = useState('');
  const addLesson = async (sectionId: string, kind: string) => {
    const title = window.prompt(`Tên ${KIND_LABEL[kind].toLowerCase()} mới`);
    if (!title) return;
    const r: any = await call(`/admin/sections/${sectionId}/lessons`, 'POST', { title, kind }, 'Đã thêm bài');
    if (r) router.push(url('content', r.id));
  };
  return (
    <div className="outline">
      {course.sections.map((s: any, si: number) => (
        <div className="sec" key={s.id}>
          <div className="sec-h">
            <span className="grow">Chương {si + 1}: {s.title}</span>
            <button className="icon-btn" style={{ width: 28, height: 28 }} title="Đổi tên chương" onClick={() => { const t = window.prompt('Tên chương', s.title); if (t) call(`/admin/sections/${s.id}`, 'PATCH', { title: t }); }}>✎</button>
            <button className="icon-btn" style={{ width: 28, height: 28 }} title="Xóa chương" disabled={busy} onClick={() => window.confirm(`Xóa chương "${s.title}" và ${s.lessons.length} bài trong đó?`) && call(`/admin/sections/${s.id}`, 'DELETE', undefined, 'Đã xóa chương')}><Trash2 size={15} /></button>
          </div>
          {s.lessons.map((l: any) => {
            const Icon = KIND_ICON[l.kind];
            const warn = l.kind === 'VIDEO' && !l.mediaKey;
            return (
              <Link key={l.id} href={url('content', l.id)} className={`les${current?.id === l.id ? ' on' : ''}`} style={{ textDecoration: 'none' }}>
                <Icon size={16} className="muted" />
                <span className="grow">{l.title}</span>
                {l.isPreview && <span className="tag tag-brand">Học thử</span>}
                {warn && <span className="tag tag-warn">Chưa có video</span>}
              </Link>
            );
          })}
          <div className="add">
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => addLesson(s.id, 'VIDEO')}><Plus size={14} />Video</button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => addLesson(s.id, 'TEXT')}><Plus size={14} />Bài đọc</button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => addLesson(s.id, 'QUIZ')}><Plus size={14} />Kiểm tra</button>
          </div>
        </div>
      ))}
      <form className="add" style={{ padding: 14 }} onSubmit={(e) => { e.preventDefault(); if (newSec.trim()) { call(`/admin/courses/${course.id}/sections`, 'POST', { title: newSec.trim() }, 'Đã thêm chương'); setNewSec(''); } }}>
        <input className="input input-sm grow" placeholder="Tên chương mới" value={newSec} onChange={(e) => setNewSec(e.target.value)} />
        <button className="btn btn-secondary btn-sm" disabled={busy || !newSec.trim()}>Thêm chương</button>
      </form>
    </div>
  );
}

function LessonPane({ lesson, media, call, busy }: any) {
  const [f, setF] = useState({ title: lesson.title, body: lesson.body ?? '', isPreview: lesson.isPreview, mediaAssetId: lesson.mediaAssetId ?? '' });
  useEffect(() => { setF({ title: lesson.title, body: lesson.body ?? '', isPreview: lesson.isPreview, mediaAssetId: lesson.mediaAssetId ?? '' }); }, [lesson]);
  const ready = media.filter((m: any) => m.status === 'READY');
  const save = () => call(`/admin/lessons/${lesson.id}`, 'PATCH', { title: f.title, body: f.body, isPreview: f.isPreview, ...(f.mediaAssetId && f.mediaAssetId !== lesson.mediaAssetId ? { mediaAssetId: f.mediaAssetId } : {}) });
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <h3>{KIND_LABEL[lesson.kind]}</h3>
          <div className="row-sm">
            <button className="icon-btn" title="Chuyển lên" disabled={busy} onClick={() => call(`/admin/lessons/${lesson.id}/move`, 'POST', { dir: 'up' }, 'Đã đổi thứ tự')}><ArrowUp size={16} /></button>
            <button className="icon-btn" title="Chuyển xuống" disabled={busy} onClick={() => call(`/admin/lessons/${lesson.id}/move`, 'POST', { dir: 'down' }, 'Đã đổi thứ tự')}><ArrowDown size={16} /></button>
            <button className="icon-btn" title="Xóa bài" disabled={busy} onClick={() => window.confirm(`Xóa bài "${lesson.title}"?`) && call(`/admin/lessons/${lesson.id}`, 'DELETE', undefined, 'Đã xóa bài')}><Trash2 size={16} /></button>
          </div>
        </div>
        <div className="card-body">
          <div className="field"><label className="label" htmlFor="lt">Tên bài</label><input id="lt" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          {lesson.kind === 'VIDEO' && (
            <div className="field">
              <label className="label" htmlFor="lm">Video</label>
              <select id="lm" className="input" value={f.mediaAssetId} onChange={(e) => setF({ ...f, mediaAssetId: e.target.value })}>
                <option value="">Chọn video đã chuyển mã xong</option>
                {ready.map((m: any) => <option key={m.id} value={m.id}>{m.filename} ({clock(m.durationSec)})</option>)}
              </select>
              <div className="hint">{lesson.media ? `Đang gắn: ${lesson.media.filename}, ${lesson.media.status === 'READY' ? `${clock(lesson.media.durationSec)}, mã hóa HLS ${(lesson.media.renditions ?? []).join(', ')}` : 'đang chuyển mã'}` : 'Chưa gắn video.'} Tải video mới ở <Link href="/media">Thư viện video</Link>.</div>
            </div>
          )}
          {lesson.kind !== 'QUIZ' && (
            <div className="field"><label className="label" htmlFor="lb">{lesson.kind === 'TEXT' ? 'Nội dung bài đọc' : 'Mô tả dưới video'}</label>
              <textarea id="lb" className="input textarea" rows={lesson.kind === 'TEXT' ? 14 : 5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
              <div className="hint">Xuống dòng để tách đoạn. Dòng bắt đầu bằng "- " thành gạch đầu dòng.</div></div>
          )}
          <label className="check"><input type="checkbox" checked={f.isPreview} onChange={(e) => setF({ ...f, isPreview: e.target.checked })} /> Cho học thử miễn phí (người chưa mua xem được bài này)</label>
          <div className="row" style={{ marginTop: 16 }}><button className="btn" disabled={busy} onClick={save}>Lưu bài học</button><span className="small muted">Lưu vào bản nháp. Học viên thấy sau khi xuất bản.</span></div>
        </div>
      </div>
      {lesson.kind === 'QUIZ' && <QuizEditor lesson={lesson} call={call} busy={busy} />}
    </div>
  );
}

function InfoForm({ course, call, busy, staff }: any) {
  const [owner, setOwner] = useState<string>(course.ownerId ?? '');
  const [f, setF] = useState({
    title: course.title, summary: course.summary, description: course.description, instructor: course.instructor, category: course.category ?? '',
    level: course.level, coverColor: course.coverColor, outcomes: (course.outcomes ?? []).join('\n'), requirements: (course.requirements ?? []).join('\n'),
    accessMode: course.accessMode, priceVnd: String(course.priceVnd ?? 0),
  });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = () => call(`/admin/courses/${course.id}`, 'PATCH', {
    ...f, priceVnd: Number(f.priceVnd || 0),
    outcomes: f.outcomes.split('\n').map((s: string) => s.trim()).filter(Boolean), requirements: f.requirements.split('\n').map((s: string) => s.trim()).filter(Boolean),
  });
  return (
    <div className="grid-2">
      <div className="card card-pad">
        <h3 style={{ marginBottom: 16 }}>Giới thiệu khóa học</h3>
        <div className="field"><label className="label">Tên khóa học</label><input className="input" value={f.title} onChange={set('title')} /></div>
        <div className="field"><label className="label">Tóm tắt một câu</label><input className="input" value={f.summary} onChange={set('summary')} maxLength={300} /></div>
        <div className="field"><label className="label">Mô tả chi tiết</label><textarea className="input textarea" rows={6} value={f.description} onChange={set('description')} /></div>
        <div className="field"><label className="label">Bạn sẽ học được gì</label><textarea className="input textarea" rows={5} value={f.outcomes} onChange={set('outcomes')} /><div className="hint">Mỗi dòng một ý, tối đa 12 ý.</div></div>
        <div className="field"><label className="label">Yêu cầu đầu vào</label><textarea className="input textarea" rows={3} value={f.requirements} onChange={set('requirements')} /></div>
      </div>
      <div className="stack">
        <div className="card card-pad">
          <h3 style={{ marginBottom: 16 }}>Hình thức bán</h3>
          <div className="field"><label className="label">Ai được học</label>
            <select className="input" value={f.accessMode} onChange={set('accessMode')}>
              <option value="FREE">Miễn phí: ai đăng ký cũng học được</option>
              <option value="PAID">Trả phí: mua lẻ hoặc doanh nghiệp cấp</option>
              <option value="PRIVATE">Riêng tư: chỉ cấp qua dự án, mã kích hoạt</option>
            </select></div>
          {f.accessMode === 'PAID' && <div className="field"><label className="label">Học phí (đồng)</label><input className="input num" inputMode="numeric" value={f.priceVnd} onChange={(e) => setF({ ...f, priceVnd: e.target.value.replace(/\D/g, '') })} /></div>}
          <p className="small muted">Hình thức và giá có hiệu lực ngay khi lưu, không cần xuất bản lại.</p>
        </div>
        <div className="card card-pad">
          <h3 style={{ marginBottom: 16 }}>Phân loại</h3>
          <div className="field"><label className="label">Giảng viên</label><input className="input" value={f.instructor} onChange={set('instructor')} /></div>
          <div className="field"><label className="label">Lĩnh vực</label><input className="input" value={f.category} onChange={set('category')} /></div>
          <div className="field"><label className="label">Trình độ</label><select className="input" value={f.level} onChange={set('level')}><option>Cơ bản</option><option>Trung cấp</option><option>Nâng cao</option></select></div>
          <div className="field"><label className="label">Màu ảnh bìa</label><div className="row"><input type="color" value={f.coverColor} onChange={set('coverColor')} style={{ width: 48, height: 36, border: 0, background: 'none' }} /><span className="small muted num">{f.coverColor}</span></div></div>
        </div>
        {staff && (
          <div className="card card-pad">
            <h3 style={{ marginBottom: 8 }}>Giảng viên phụ trách</h3>
            <p className="small muted" style={{ marginBottom: 12 }}>Chỉ người này và quản trị được sửa nội dung, trả lời hỏi đáp của khóa.</p>
            {!course.ownerId && <div className="notice notice-warn" style={{ marginBottom: 12 }}>Khóa chưa có người phụ trách nên giảng viên chưa sửa được.</div>}
            <div className="row">
              <select className="input grow" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Giảng viên phụ trách">
                <option value="" disabled>Chọn giảng viên</option>
                {staff.map((u: any) => <option key={u.id} value={u.id}>{u.fullName} ({u.email})</option>)}
              </select>
              <button className="btn btn-secondary" disabled={busy || !owner || owner === course.ownerId} onClick={() => call(`/admin/courses/${course.id}`, 'PATCH', { ownerId: owner }, 'Đã đổi giảng viên phụ trách')}>Lưu</button>
            </div>
          </div>
        )}
        <button className="btn btn-lg" disabled={busy} onClick={save}>Lưu thông tin</button>
      </div>
    </div>
  );
}
