'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Award, BookOpen, KeyRound, LayoutDashboard, LogOut, UserRound } from 'lucide-react';
import { initials, ROLE_LABEL } from '@lms/ui/format';
import { api } from '@/lib/api';

export function UserMenu({ me, adminUrl }: { me: { fullName: string; email: string; role: string }; adminUrl: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('click', off);
    return () => document.removeEventListener('click', off);
  }, []);
  // Phiên mở bằng đăng nhập một lần: sang máy chủ SSO đăng xuất luôn phiên bên đó, rồi quay về trang chủ
  const logout = async () => { const r = await api<{ ssoLogoutUrl?: string }>('/auth/logout', { method: 'POST', body: { app: 'web' } }); window.location.href = r?.ssoLogoutUrl ?? '/'; };
  return (
    <div className="user-menu" ref={ref}>
      <button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} aria-label="Tài khoản">
        <span className="avatar">{initials(me.fullName)}</span>
      </button>
      {open && (
        <div className="pop" role="menu">
          <div className="who"><div className="strong">{me.fullName}</div><div className="small muted">{me.email}</div><div className="tiny muted">{ROLE_LABEL[me.role]}</div></div>
          <Link href="/my-learning" onClick={() => setOpen(false)}><BookOpen size={18} /> Học của tôi</Link>
          <Link href="/my-learning?tab=certificates" onClick={() => setOpen(false)}><Award size={18} /> Chứng chỉ</Link>
          <Link href="/activate" onClick={() => setOpen(false)}><KeyRound size={18} /> Nhập mã kích hoạt</Link>
          <Link href="/account" onClick={() => setOpen(false)}><UserRound size={18} /> Tài khoản và bảo mật</Link>
          {adminUrl && <a href={adminUrl}><LayoutDashboard size={18} /> Trang quản trị</a>}
          <button className="item" onClick={logout}><LogOut size={18} /> Đăng xuất</button>
        </div>
      )}
    </div>
  );
}
