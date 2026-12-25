import type { Metadata } from 'next';
import '@lms/ui/styles.css';
import 'katex/dist/katex.min.css';
import './app.css';

export const metadata: Metadata = {
  title: { default: 'Học Viện LMS: khóa học trực tuyến cho người đi làm', template: '%s | Học Viện LMS' },
  description: 'Khóa học trực tuyến về lập trình, dữ liệu, quản lý và kỹ năng. Học thử miễn phí, nhận chứng chỉ khi hoàn thành.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
