import Link from 'next/link';
import { Search } from 'lucide-react';
import { HeaderUser } from './HeaderUser';
import { Logo } from './Logo';

/** Đầu trang dùng chung, không đọc phiên đăng nhập (để trang công khai dựng sẵn được); phần theo người xem là HeaderUser. */
export function SiteHeader({ q }: { q?: string }) {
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
          <HeaderUser />
        </nav>
      </div>
    </header>
  );
}
