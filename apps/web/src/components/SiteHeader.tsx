import Link from 'next/link';
import { Search } from 'lucide-react';
import { ADMIN_URL, getMe, isStaff } from '@/lib/server';
import { Logo } from './Logo';
import { UserMenu } from './UserMenu';

export async function SiteHeader({ q }: { q?: string }) {
  const me = await getMe();
  return (
    <header className="site-header">
      <div className="container in">
        <Logo />
        <form className="header-search" action="/search" role="search">
          <Search size={18} aria-hidden="true" />
          <input name="q" defaultValue={q} placeholder="Bạn muốn học gì? Gõ có dấu hoặc không dấu đều được" aria-label="Tìm khóa học" />
        </form>
        <nav className="header-nav">
          <Link href="/search" className="hide-sm">Khám phá</Link>
          <Link href="/business" className="hide-sm">Cho doanh nghiệp</Link>
          {me ? (
            <>
              <Link href="/my-learning">Học của tôi</Link>
              <UserMenu me={me} adminUrl={isStaff(me.role) ? ADMIN_URL : null} />
            </>
          ) : (
            <>
              <Link href="/login">Đăng nhập</Link>
              <Link href="/register" className="btn btn-sm" style={{ color: '#fff', marginLeft: 4 }}>Tham gia miễn phí</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
