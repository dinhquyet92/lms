import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';

// Dải thông báo bản demo chỉ hiện khi DEMO_MODE=on (đọc lúc chạy)
export const dynamic = 'force-dynamic';

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {process.env.DEMO_MODE === 'on' && <div className="demo-note">Bản demo: dữ liệu mẫu, thanh toán VNPay giả lập, email gửi vào hộp thư mô phỏng</div>}
      <a href="#main" className="skip-link">Bỏ qua tới nội dung chính</a>
      <SiteHeader />
      <main id="main" tabIndex={-1} style={{ flex: 1 }}>{children}</main>
      <SiteFooter />
    </div>
  );
}
