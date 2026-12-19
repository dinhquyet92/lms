import type { Metadata } from 'next';
import './globals.css';
import { Header } from '@/components/Header';
import { MeProvider } from '@/lib/me';

export const metadata: Metadata = { title: 'Học Viện LMS (demo)', description: 'Bản demo nền tảng bán khóa học' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <MeProvider>
          <div className="demo-ribbon">Bản demo: dữ liệu mẫu, thanh toán VNPay giả lập, email ghi vào hộp thư mô phỏng</div>
          <Header />
          <main className="wrap main">{children}</main>
        </MeProvider>
      </body>
    </html>
  );
}
