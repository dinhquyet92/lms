'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { UserMenu } from './UserMenu';

export interface WebConfig { demo: boolean; me: { id: string; email: string; fullName: string; role: string } | null; cartCount: number; adminUrl: string | null }

/**
 * Phần đầu trang theo người xem. Trang công khai được dựng sẵn cho mọi người, nên phần này hỏi /web-config sau khi tải.
 * Các thành phần khác (nút Thêm vào giỏ) gọi refresh() để số trên giỏ cập nhật.
 */
const Ctx = createContext<{ cfg: WebConfig | null; refresh: () => void }>({ cfg: null, refresh: () => {} });
export const useWebConfig = () => useContext(Ctx);

export function WebConfigProvider({ children }: { children: React.ReactNode }) {
  const [cfg, setCfg] = useState<WebConfig | null>(null);
  const path = usePathname();
  const refresh = useCallback(() => {
    fetch('/web-config', { cache: 'no-store', credentials: 'same-origin' }).then((r) => r.json()).then(setCfg).catch(() => {});
  }, []);
  useEffect(() => { refresh(); }, [refresh, path]);
  return <Ctx.Provider value={{ cfg, refresh }}>{children}</Ctx.Provider>;
}

export function DemoNote() {
  const { cfg } = useWebConfig();
  if (!cfg?.demo) return null;
  return <div className="demo-note">Bản demo: dữ liệu mẫu, thanh toán VNPay giả lập, email gửi vào hộp thư mô phỏng</div>;
}

export function HeaderUser() {
  const { cfg } = useWebConfig();
  // Chưa biết người xem: giữ chỗ để đầu trang không nhảy
  if (!cfg) return <span style={{ width: 160 }} aria-hidden="true" />;
  const cart = (
    <Link href="/cart" className="cart-link" aria-label={`Giỏ hàng, ${cfg.cartCount} khóa`}>
      <ShoppingCart size={20} />{cfg.cartCount > 0 && <span className="cart-count">{cfg.cartCount}</span>}
    </Link>
  );
  if (cfg.me) {
    return (
      <>
        {cart}
        <Link href="/my-learning">Học của tôi</Link>
        <UserMenu me={cfg.me} adminUrl={cfg.adminUrl} />
      </>
    );
  }
  return (
    <>
      <Link href="/login">Đăng nhập</Link>
      <Link href="/register" className="btn btn-sm" style={{ color: '#fff', marginLeft: 4 }}>Tham gia miễn phí</Link>
    </>
  );
}
