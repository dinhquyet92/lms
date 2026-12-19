'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { isStaff, useMe } from '@/lib/me';
import { Loading } from '@/components/ui';

const LINKS: [string, string, string[]][] = [
  ['/admin', 'Tổng quan', ['ADMIN', 'ACCOUNTANT', 'INSTRUCTOR']],
  ['/admin/courses', 'Khóa học', ['ADMIN', 'INSTRUCTOR']],
  ['/admin/orders', 'Đơn hàng và chuyển khoản', ['ADMIN', 'ACCOUNTANT']],
  ['/admin/projects', 'Dự án doanh nghiệp', ['ADMIN', 'ORG_MANAGER']],
  ['/admin/mailbox', 'Hộp thư mô phỏng', ['ADMIN']],
  ['/admin/audit', 'Nhật ký kiểm toán', ['ADMIN']],
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { me, loaded } = useMe();
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (loaded && !isStaff(me?.role)) router.replace('/login?next=/admin');
    if (loaded && me?.role === 'ORG_MANAGER' && path === '/admin') router.replace('/admin/projects');
  }, [loaded, me, router, path]);
  if (!loaded || !isStaff(me?.role)) return <Loading />;
  return (
    <div className="admin">
      <nav className="admin-nav">
        <div className="grp">Back-office</div>
        {LINKS.filter(([, , roles]) => roles.includes(me!.role)).map(([href, label]) => (
          <Link key={href} href={href} className={(href === '/admin' ? path === href : path.startsWith(href)) ? 'on' : ''}>{label}</Link>
        ))}
        <p className="hint" style={{ padding: '10px 12px 4px' }}>Khi chạy thật, back-office tách riêng và chỉ vào được qua VPN.</p>
      </nav>
      <div>{children}</div>
    </div>
  );
}
