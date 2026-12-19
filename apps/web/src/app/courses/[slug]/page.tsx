'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from '@/lib/me';
import { ErrorBox, Loading, ModeBadge, Price } from '@/components/ui';

const fmtMin = (s: number) => `${Math.round(s / 60)} phút`;

export default function CourseDetail() {
  const { slug } = useParams<{ slug: string }>();
  const { me, loaded } = useMe();
  const router = useRouter();
  const [c, setC] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (loaded) api(`/courses/${slug}`).then(setC).catch((e) => setErr(e.message)); }, [slug, loaded, me]);

  const enrollFree = async () => {
    if (!me) return router.push(`/login?next=/courses/${slug}`);
    setBusy(true);
    try { await api(`/courses/${slug}/enroll-free`, { method: 'POST' }); router.push(`/learn/${slug}`); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  };

  if (err) return <ErrorBox error={err} />;
  if (!c) return <Loading />;
  return (
    <div className="two">
      <div>
        <div className="row" style={{ marginBottom: 8 }}><ModeBadge mode={c.accessMode} /><span className="muted small">{c.level} · {c.lessonCount} bài · {c.totalMinutes} phút · {c.instructor}</span></div>
        <h1>{c.title}</h1>
        <p className="sub" style={{ whiteSpace: 'pre-line', marginTop: 10 }}>{c.description}</p>
        <h2 style={{ marginTop: 26 }}>Nội dung khóa học</h2>
        <div className="curriculum">
          {c.sections.map((s: any) => (
            <div className="sec" key={s.id}>
              <div className="sec-h">{s.title}</div>
              {s.lessons.map((l: any) => (
                <div className="les" key={l.id}>
                  <span>{l.kind === 'VIDEO' ? '▶' : '📄'} {l.title}{l.isPreview && <span className="badge ok" style={{ marginLeft: 8 }}>Học thử</span>}</span>
                  <span className="muted small">{fmtMin(l.durationSec)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <aside className="card" style={{ position: 'sticky', top: 76 }}>
        <div className="cover" style={{ background: c.coverColor, borderRadius: 8, marginBottom: 14 }}><span>{c.title}</span></div>
        <div style={{ marginBottom: 14 }}><Price mode={c.accessMode} price={c.priceVnd} /></div>
        {c.hasAccess ? (
          <Link href={`/learn/${slug}`} className="btn lg block ok">Vào học</Link>
        ) : c.accessMode === 'FREE' ? (
          <button className="btn lg block" disabled={busy} onClick={enrollFree}>Học ngay miễn phí</button>
        ) : c.accessMode === 'PAID' ? (
          <>
            <Link href={me ? `/checkout/${slug}` : `/login?next=/checkout/${slug}`} className="btn lg block">Mua khóa học</Link>
            <p className="muted small" style={{ marginTop: 10 }}>Thanh toán qua VNPay hoặc chuyển khoản ngân hàng. Doanh nghiệp mua cho nhóm, hãy liên hệ để có hợp đồng dự án.</p>
          </>
        ) : null}
        <p className="muted small" style={{ marginTop: 12 }}>Có mã kích hoạt từ đơn vị? <Link href="/activate">Nhập mã</Link></p>
      </aside>
    </div>
  );
}
