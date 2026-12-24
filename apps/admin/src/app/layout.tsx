import type { Metadata } from 'next';
import '@lms/ui/styles.css';
import 'katex/dist/katex.min.css';
import './admin.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { default: 'Quản trị Học Viện LMS', template: '%s | Quản trị LMS' }, robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
