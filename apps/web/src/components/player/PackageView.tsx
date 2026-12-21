'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowRight, CircleCheck, CircleX, Maximize2 } from 'lucide-react';
import { LessonBody } from './LessonExtras';
import { api } from '@/lib/api';

const STD: Record<string, string> = { SCORM12: 'SCORM 1.2', SCORM2004: 'SCORM 2004', CMI5: 'cmi5' };

/**
 * Bài gói nội dung: mở gói trong khung ở miền nội dung riêng. Gói lưu dữ liệu thẳng về máy chủ;
 * trang này chỉ nghe thông báo trạng thái (postMessage, đúng miền nội dung) để cập nhật tiến độ.
 */
export function PackageView({ slug, lesson, next }: { slug: string; lesson: any; next: any }) {
  const router = useRouter();
  const p = lesson.package;
  const [st, setSt] = useState<any>(p.status);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== p.contentOrigin || e.data?.type !== 'lms-package' || !e.data.status) return;
      const s = e.data.status;
      setSt((old: any) => {
        if (s.done && !old?.done) { setToast(s.completedCourse ? 'Chúc mừng! Bạn đã hoàn thành khóa học.' : 'Bài này đã được ghi nhận hoàn thành.'); router.refresh(); }
        return { ...s, done: s.done ?? old?.done };
      });
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [p.contentOrigin, router]);
  // cmi5: AU gửi kết quả thẳng về kho xAPI, trang học hỏi lại trạng thái định kỳ
  useEffect(() => {
    if (p.standard !== 'CMI5') return;
    let stop = false;
    const t = setInterval(async () => {
      if (stop) return;
      try {
        const s = await api(`/learn/${slug}/lessons/${lesson.id}/package-status`);
        setSt((old: any) => {
          if (s.done && !old?.done) { setToast('Bài này đã được ghi nhận hoàn thành.'); router.refresh(); }
          return s;
        });
        if (s.done) clearInterval(t);
      } catch { /* thử lại lần sau */ }
    }, 5000);
    return () => { stop = true; clearInterval(t); };
  }, [p.standard, slug, lesson.id, router]);
  const done = st?.done ?? (st ? st.success === 'passed' || (st.completion === 'completed' && st.success !== 'failed') : false);
  return (
    <div className="stack-lg">
      <div className="spread">
        <h2 style={{ fontSize: 24 }}>{lesson.title}</h2>
        <span className="tag">{STD[p.standard]}</span>
      </div>
      <LessonBody html={lesson.bodyHtml} />
      {p.launchUrl ? (
        <div className="pkg-frame">
          <iframe id="pkg" src={p.launchUrl} title={`Nội dung bài: ${lesson.title}`} allow="fullscreen; autoplay" />
          <button className="btn btn-sm btn-ghost pkg-full" onClick={() => document.getElementById('pkg')?.requestFullscreen?.()}><Maximize2 size={14} />Toàn màn hình</button>
        </div>
      ) : <div className="notice notice-warn">Không mở được gói này.</div>}
      <div role="status" aria-live="polite">
        {done ? <div className="notice notice-ok"><CircleCheck size={18} /><span>Đã hoàn thành{st?.scorePercent !== null && st?.scorePercent !== undefined ? `, điểm ${st.scorePercent}%` : ''}.</span></div>
          : st?.success === 'failed' ? <div className="notice notice-warn"><CircleX size={18} /><span>Chưa đạt{st.scorePercent !== null ? ` (${st.scorePercent}%, cần ${p.passPercent}%)` : ''}. Bạn có thể học lại trong khung trên.</span></div>
          : <p className="small muted">Bài tự ghi nhận hoàn thành khi bạn học xong nội dung trong khung{p.graded ? `, cần đạt ${p.passPercent}%` : ''}. Tiến độ được lưu để lần sau học tiếp.</p>}
      </div>
      {done && next && <div><Link href={`/learn/${slug}?lesson=${next.id}`} className="btn btn-lg">Bài tiếp theo <ArrowRight size={18} /></Link></div>}
      {toast && <div className="toast" role="status" onClick={() => setToast(null)}>{toast}</div>}
    </div>
  );
}
