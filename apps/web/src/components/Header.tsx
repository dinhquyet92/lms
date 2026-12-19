'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ROLE_LABEL } from '@/lib/api';
import { isStaff, useMe } from '@/lib/me';

export function Header() {
  const { me, refresh } = useMe();
  const router = useRouter();
  const logout = async () => { await api('/auth/logout', { method: 'POST' }); await refresh(); router.push('/'); };
  return (
    <header className="topbar">
      <div className="wrap topbar-in">
        <Link href="/" className="brand"><span className="brand-mark">L</span> Học Viện LMS</Link>
        <nav className="nav">
          <Link href="/">Khóa học</Link>
          {me && <Link href="/me">Khóa của tôi</Link>}
          {me && <Link href="/activate">Nhập mã kích hoạt</Link>}
          {isStaff(me?.role) && <Link href="/admin" className="nav-admin">Quản trị</Link>}
        </nav>
        <div className="who">
          {me ? (
            <>
              <span className="who-name">{me.fullName}<small>{ROLE_LABEL[me.role]}</small></span>
              <button className="btn ghost sm" onClick={logout}>Đăng xuất</button>
            </>
          ) : (
            <>
              <Link className="btn ghost sm" href="/login">Đăng nhập</Link>
              <Link className="btn sm" href="/register">Đăng ký</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
