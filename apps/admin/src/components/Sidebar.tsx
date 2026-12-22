'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3, BookOpen, Landmark, PackageOpen, TicketPercent, TrendingUp, CheckSquare, Database, Plug, Building2, ClipboardCheck, ExternalLink, FileText, Film, History, KeyRound, ListChecks, LogOut, Mail, MessageSquare, Receipt, ShieldCheck, Users,
} from 'lucide-react';
import { Library } from 'lucide-react';
import { initials, ROLE_LABEL } from '@lms/ui/format';
import { api } from '@/lib/api';
import { LogoMark } from './Logo';

type Item = { href: string; label: string; icon: any; roles: string[]; badge?: string };
const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Chung', items: [{ href: '/', label: 'Tổng quan', icon: BarChart3, roles: ['ADMIN', 'ACCOUNTANT', 'INSTRUCTOR'] }] },
  { title: 'Nội dung', items: [
    { href: '/courses', label: 'Khóa học', icon: BookOpen, roles: ['ADMIN', 'INSTRUCTOR'] },
    { href: '/media', label: 'Thư viện video', icon: Film, roles: ['ADMIN', 'INSTRUCTOR'] },
    { href: '/library', label: 'Thư viện số', icon: Library, roles: ['ADMIN', 'INSTRUCTOR'] },
    { href: '/reviews', label: 'Chấm bài', icon: CheckSquare, roles: ['ADMIN', 'INSTRUCTOR'], badge: 'reviews' },
    { href: '/qa', label: 'Hỏi đáp', icon: MessageSquare, roles: ['ADMIN', 'INSTRUCTOR'], badge: 'qa' },
  ] },
  { title: 'Bán hàng', items: [
    { href: '/orders', label: 'Đơn hàng', icon: Receipt, roles: ['ADMIN', 'ACCOUNTANT'], badge: 'orders' },
    { href: '/reconciliation', label: 'Đối soát VNPay', icon: ClipboardCheck, roles: ['ADMIN', 'ACCOUNTANT'], badge: 'reconciliation' },
    { href: '/bank', label: 'Giao dịch ngân hàng', icon: Landmark, roles: ['ADMIN', 'ACCOUNTANT'], badge: 'bank' },
    { href: '/invoices', label: 'Hóa đơn điện tử', icon: FileText, roles: ['ADMIN', 'ACCOUNTANT'] },
    { href: '/reports', label: 'Báo cáo doanh thu', icon: TrendingUp, roles: ['ADMIN', 'ACCOUNTANT'] },
    { href: '/coupons', label: 'Mã giảm giá', icon: TicketPercent, roles: ['ADMIN', 'ACCOUNTANT'] },
    { href: '/bundles', label: 'Combo khóa học', icon: PackageOpen, roles: ['ADMIN', 'ACCOUNTANT'] },
  ] },
  { title: 'Doanh nghiệp', items: [{ href: '/projects', label: 'Dự án đào tạo', icon: Building2, roles: ['ADMIN', 'ORG_MANAGER'] }] },
  { title: 'Hệ thống', items: [
    { href: '/users', label: 'Người dùng', icon: Users, roles: ['ADMIN'] },
    { href: '/privacy', label: 'Dữ liệu cá nhân', icon: ShieldCheck, roles: ['ADMIN'], badge: 'privacy' },
    { href: '/mailbox', label: 'Hộp thư mô phỏng', icon: Mail, roles: ['ADMIN'] },
    { href: '/lti', label: 'Kết nối LTI', icon: Plug, roles: ['ADMIN'] },
    { href: '/xapi', label: 'Kho xAPI', icon: Database, roles: ['ADMIN'] },
    { href: '/audit', label: 'Nhật ký thao tác', icon: History, roles: ['ADMIN'] },
    { href: '/system', label: 'Hàng đợi xử lý', icon: ListChecks, roles: ['ADMIN'] },
  ] },
  { title: 'Tài khoản', items: [{ href: '/security', label: 'Xác thực hai lớp', icon: KeyRound, roles: ['ADMIN', 'ACCOUNTANT', 'INSTRUCTOR', 'ORG_MANAGER'] }] },
];

export function Sidebar({ me, siteUrl, badges }: { me: { fullName: string; email: string; role: string }; siteUrl: string; badges: Record<string, number> }) {
  const path = usePathname();
  // Phiên mở bằng đăng nhập một lần: sang máy chủ SSO đăng xuất luôn phiên bên đó, rồi quay về trang đăng nhập
  const logout = async () => { const r = await api<{ ssoLogoutUrl?: string }>('/auth/logout', { method: 'POST', body: { app: 'admin' } }); window.location.href = r?.ssoLogoutUrl ?? '/login'; };
  return (
    <aside className="side">
      <div className="side-top"><LogoMark /><div>Học Viện LMS<small>Quản trị · bản demo</small></div></div>
      <nav>
        {GROUPS.map((g) => {
          const items = g.items.filter((i) => i.roles.includes(me.role));
          if (!items.length) return null;
          return (
            <div key={g.title}>
              <div className="grp">{g.title}</div>
              {items.map((i) => {
                const on = i.href === '/' ? path === '/' : path.startsWith(i.href);
                const n = i.badge ? badges[i.badge] : 0;
                return <Link key={i.href} href={i.href} className={`nav${on ? ' on' : ''}`}><i.icon size={18} />{i.label}{n ? <span className="badge">{n}</span> : null}</Link>;
              })}
            </div>
          );
        })}
        <div className="grp">Khác</div>
        <a className="nav" href={siteUrl} target="_blank" rel="noreferrer"><ExternalLink size={18} />Xem trang học viên</a>
      </nav>
      <div className="side-foot">
        <span className="avatar">{initials(me.fullName)}</span>
        <div className="who"><b>{me.fullName}</b><span className="muted">{ROLE_LABEL[me.role]}</span></div>
        <button className="icon-btn" title="Đăng xuất" aria-label="Đăng xuất" onClick={logout}><LogOut size={18} /></button>
      </div>
    </aside>
  );
}
