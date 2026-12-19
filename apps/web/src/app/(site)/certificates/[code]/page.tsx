import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BadgeCheck, Download } from 'lucide-react';
import { date } from '@lms/ui/format';
import { serverApi, trySafe } from '@/lib/server';

interface Cert { code: string; issuedAt: string; learnerName: string; courseTitle: string; courseSlug: string; instructor: string; hours: number; hasPdf: boolean }
const load = (code: string) => trySafe(serverApi<Cert>(`/certificates/${encodeURIComponent(code)}`));

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const c = await load((await params).code);
  return { title: c ? `Chứng chỉ ${c.courseTitle}` : 'Không tìm thấy chứng chỉ', robots: { index: false } };
}

export default async function CertificatePage({ params }: { params: Promise<{ code: string }> }) {
  const c = await load((await params).code);
  if (!c) notFound();
  return (
    <div className="container" style={{ padding: '40px 24px 64px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: 40, alignItems: 'start' }}>
      <div className="cert-sheet">
        <div className="org">HỌC VIỆN LMS</div>
        <div className="small muted">CHỨNG CHỈ HOÀN THÀNH KHÓA HỌC</div>
        <div className="muted" style={{ marginTop: '9%' }}>Chứng nhận</div>
        <div className="name">{c.learnerName}</div>
        <div className="muted">đã hoàn thành khóa học</div>
        <div className="course">{c.courseTitle}</div>
        <div className="small muted" style={{ marginTop: '3%' }}>Giảng viên {c.instructor}<span className="dot" />{c.hours} giờ<span className="dot" />Cấp ngày {date(c.issuedAt)}</div>
        <div className="small strong" style={{ position: 'absolute', bottom: '8%' }}>Mã chứng chỉ: {c.code}</div>
      </div>
      <aside className="card card-pad stack">
        <div className="row" style={{ color: 'var(--ok)' }}><BadgeCheck size={24} /><span className="strong">Chứng chỉ hợp lệ</span></div>
        <p className="small sub">Học Viện LMS xác nhận {c.learnerName} đã hoàn thành khóa học <Link href={`/courses/${c.courseSlug}`}>{c.courseTitle}</Link> ngày {date(c.issuedAt)}.</p>
        {c.hasPdf && <a className="btn btn-block" href={`/api/certificates/${c.code}/pdf`}><Download size={18} />Tải bản PDF</a>}
        <p className="tiny muted">Ai có đường dẫn hoặc quét mã QR trên bản PDF đều kiểm tra được chứng chỉ này.</p>
      </aside>
    </div>
  );
}
