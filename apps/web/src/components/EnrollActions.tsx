'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CircleCheck, CirclePlay, PackageOpen, ShoppingCart } from 'lucide-react';
import { vnd } from '@lms/ui/format';
import { api } from '@/lib/api';
import { useWebConfig } from './HeaderUser';

interface Viewer { loggedIn: boolean; hasAccess: boolean; inCart: boolean }
interface BundleLite { slug: string; title: string; priceVnd: number; listTotalVnd: number; courses: string[] }

function useViewer(slug: string) {
  const [v, setV] = useState<Viewer | null>(null);
  const load = () => api<Viewer>(`/courses/${encodeURIComponent(slug)}/viewer`).then(setV).catch(() => setV({ loggedIn: false, hasAccess: false, inCart: false }));
  useEffect(() => { load(); }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps
  return { v, reload: load };
}

/** Khung mua trên trang khóa học (trang dựng sẵn): hỏi riêng trạng thái của người xem. */
export function CourseBuyBox({ slug, mode, priceVnd, previewCount, tryHref, bundles }: {
  slug: string; mode: string; priceVnd: number; previewCount: number; tryHref: string | null; bundles: BundleLite[];
}) {
  const { v, reload } = useViewer(slug);
  const { refresh } = useWebConfig();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const loggedIn = !!v?.loggedIn;
  const login = (next: string) => router.push(`/login?next=${encodeURIComponent(next)}`);

  const enrollFree = async () => {
    if (!loggedIn) return router.push(`/register?next=/courses/${slug}`);
    setBusy(true);
    try { await api(`/courses/${slug}/enroll-free`, { method: 'POST' }); router.push(`/learn/${slug}`); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  };
  const addToCart = async () => {
    if (!loggedIn) return login(`/courses/${slug}`);
    setBusy(true); setErr(null);
    try { await api('/cart/items', { body: { courseSlug: slug } }); await reload(); refresh(); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <>
      {v?.hasAccess
        ? <div className="row-sm strong" style={{ color: 'var(--ok)' }}><CircleCheck size={20} />Bạn đã có quyền học khóa này</div>
        : <div className="price">{mode === 'FREE' ? 'Miễn phí' : mode === 'PRIVATE' ? 'Khóa của đơn vị' : vnd(priceVnd)}</div>}
      {err && <div className="notice notice-bad" style={{ marginTop: 12 }}>{err}</div>}
      <div style={{ marginTop: 16 }}>
        {!v ? <button className="btn btn-lg btn-block" disabled><span className="spinner" /></button>
          : v.hasAccess ? <Link href={`/learn/${slug}`} className="btn btn-lg btn-block">Vào học</Link>
          : mode === 'FREE' ? <button className="btn btn-lg btn-block" disabled={busy} onClick={enrollFree}>Đăng ký học miễn phí</button>
          : mode === 'PAID' ? (
            <>
              <Link href={loggedIn ? `/checkout/${slug}` : `/login?next=/checkout/${slug}`} className="btn btn-lg btn-block">Mua khóa học</Link>
              {v.inCart
                ? <Link href="/cart" className="btn btn-ghost btn-lg btn-block" style={{ marginTop: 10 }}><ShoppingCart size={18} />Đã trong giỏ, xem giỏ hàng</Link>
                : <button className="btn btn-ghost btn-lg btn-block" style={{ marginTop: 10 }} disabled={busy} onClick={addToCart}><ShoppingCart size={18} />Thêm vào giỏ</button>}
            </>
          ) : null}
      </div>
      {tryHref && !v?.hasAccess && (
        <>
          <Link href={tryHref} className="btn btn-ghost btn-lg btn-block" style={{ marginTop: 10 }}><CirclePlay size={18} />Học thử miễn phí</Link>
          <p className="small muted" style={{ marginTop: 8, textAlign: 'center' }}>{previewCount} bài học thử{v && !loggedIn ? ', cần đăng nhập hoặc tạo tài khoản miễn phí' : ''}</p>
        </>
      )}
      {mode === 'PAID' && !v?.hasAccess && <p className="small muted" style={{ marginTop: 10, textAlign: 'center' }}>Thanh toán qua VNPay hoặc chuyển khoản ngân hàng</p>}
      {mode === 'PAID' && !v?.hasAccess && bundles.map((b) => (
        <Link key={b.slug} href={`/combo/${b.slug}`} className="bundle-hint">
          <PackageOpen size={18} />
          <span><span className="strong">{b.title}</span>: {b.courses.length} khóa giá {vnd(b.priceVnd)}, tiết kiệm {vnd(b.listTotalVnd - b.priceVnd)}</span>
        </Link>
      ))}
    </>
  );
}

/** Khóa không có ở chế độ công khai (khóa riêng của đơn vị): người có quyền học được đưa vào học, người khác thấy không tìm thấy. */
export function PrivateCourseGate({ slug }: { slug: string }) {
  const router = useRouter();
  const [state, setState] = useState<'checking' | 'none'>('checking');
  useEffect(() => {
    api<Viewer>(`/courses/${encodeURIComponent(slug)}/viewer`)
      .then((v) => (v.hasAccess ? router.replace(`/learn/${slug}`) : setState('none')))
      .catch(() => setState('none'));
  }, [slug, router]);
  return (
    <div className="container-sm" style={{ padding: '64px 24px', textAlign: 'center' }}>
      {state === 'checking' ? <span className="spinner" /> : (
        <>
          <h1 style={{ fontSize: 28 }}>Không tìm thấy khóa học</h1>
          <p className="sub" style={{ marginTop: 8 }}>Khóa học không tồn tại, đã ngừng mở hoặc chỉ dành cho người học của một đơn vị.</p>
          <p style={{ marginTop: 20 }}><Link href="/search" className="btn">Xem các khóa học</Link></p>
        </>
      )}
    </div>
  );
}
