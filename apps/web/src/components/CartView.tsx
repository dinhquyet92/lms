'use client';
import Link from 'next/link';
import { useState } from 'react';
import { PackageOpen, ShoppingCart, Trash2 } from 'lucide-react';
import { CourseArt } from '@lms/ui/art';
import { vnd } from '@lms/ui/format';
import { api } from '@/lib/api';
import { categoryIcon } from './categoryIcon';
import { useWebConfig } from './HeaderUser';

interface Cart {
  items: { slug: string; title: string; instructor: string; coverColor: string; category: string; priceVnd: number }[];
  subtotalVnd: number; totalVnd: number;
  bundles: { slug: string; title: string; priceVnd: number; listTotalVnd: number }[];
}

export function CartView({ initial }: { initial: Cart }) {
  const [cart, setCart] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const { refresh } = useWebConfig();
  const remove = async (slug: string) => {
    setErr(null);
    try { await api(`/cart/items/${encodeURIComponent(slug)}`, { method: 'DELETE' }); setCart(await api('/cart')); refresh(); }
    catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="container-sm" style={{ padding: '32px 24px 64px' }}>
      <h1 style={{ fontSize: 28 }}>Giỏ hàng</h1>
      {err && <div className="notice notice-bad" style={{ marginTop: 16 }}>{err}</div>}
      {!cart.items.length ? (
        <div className="empty" style={{ marginTop: 24 }}>
          <ShoppingCart size={32} />
          <p>Giỏ hàng đang trống.</p>
          <Link href="/search" className="btn" style={{ marginTop: 12 }}>Khám phá khóa học</Link>
        </div>
      ) : (
        <div className="checkout" style={{ marginTop: 20 }}>
          <div>
            <p className="muted">{cart.items.length} khóa học</p>
            <ul className="cart-list">
              {cart.items.map((c) => (
                <li key={c.slug}>
                  <Link href={`/courses/${c.slug}`} className="cart-art"><CourseArt slug={c.slug} color={c.coverColor} icon={categoryIcon(c.category)} /></Link>
                  <div className="grow"><Link href={`/courses/${c.slug}`} className="strong">{c.title}</Link><div className="small muted">{c.instructor}</div></div>
                  <div className="num strong">{vnd(c.priceVnd)}</div>
                  <button className="btn btn-text btn-sm" onClick={() => remove(c.slug)} aria-label={`Bỏ ${c.title} khỏi giỏ`}><Trash2 size={16} />Bỏ</button>
                </li>
              ))}
            </ul>
            {cart.bundles.map((b) => (
              <Link key={b.slug} href={`/combo/${b.slug}`} className="bundle-hint">
                <PackageOpen size={18} />
                <span>Có <span className="strong">{b.title}</span> giá {vnd(b.priceVnd)} (mua lẻ {vnd(b.listTotalVnd)}). Xem combo trước khi thanh toán.</span>
              </Link>
            ))}
          </div>
          <aside className="card card-pad">
            <h3>Tạm tính</h3>
            <div className="summary-total" style={{ marginTop: 12 }}><span>Tổng cộng</span><span className="num">{vnd(cart.totalVnd)}</span></div>
            <p className="small muted" style={{ marginTop: 6 }}>Nhập mã ưu đãi và chọn cách thanh toán ở bước sau.</p>
            <Link href="/checkout" className="btn btn-lg btn-block" style={{ marginTop: 16 }}>Thanh toán</Link>
            <p className="tiny" style={{ marginTop: 10 }}><Link href="/search">Chọn thêm khóa học</Link></p>
          </aside>
        </div>
      )}
    </div>
  );
}
