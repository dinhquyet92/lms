import Link from 'next/link';
import { Logo } from './Logo';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container cols">
        <div>
          <Logo />
          <p className="small muted" style={{ marginTop: 12, maxWidth: 340 }}>Khóa học trực tuyến cho người đi làm và doanh nghiệp. Bản demo chạy trên dữ liệu mẫu.</p>
        </div>
        <div><h4>Học</h4><Link href="/search">Tất cả khóa học</Link><Link href="/search?price=free">Khóa miễn phí</Link><Link href="/activate">Nhập mã kích hoạt</Link></div>
        <div><h4>Doanh nghiệp</h4><Link href="/business">Đào tạo cho đội ngũ</Link><Link href="/business#lien-he">Liên hệ</Link></div>
        <div><h4>Hỗ trợ</h4><Link href="/account">Tài khoản và dữ liệu cá nhân</Link><Link href="/certificates">Xác minh chứng chỉ</Link></div>
      </div>
    </footer>
  );
}
