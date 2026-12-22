import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { DemoNote, WebConfigProvider } from '@/components/HeaderUser';

// Không đọc phiên ở khung trang: trang khóa học, combo được dựng sẵn và làm mới định kỳ (ISR).
// Dải "Bản demo" và phần người dùng ở đầu trang do trình duyệt hỏi /web-config sau khi tải.
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <WebConfigProvider>
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
        <DemoNote />
        <a href="#main" className="skip-link">Bỏ qua tới nội dung chính</a>
        <SiteHeader />
        <main id="main" tabIndex={-1} style={{ flex: 1 }}>{children}</main>
        <SiteFooter />
      </div>
    </WebConfigProvider>
  );
}
