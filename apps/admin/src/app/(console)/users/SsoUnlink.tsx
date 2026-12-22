'use client';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

/** Gỡ tài khoản đăng nhập một lần (SSO) đã gắn, ví dụ khi email bên WSO2 được cấp lại cho người khác. */
export function SsoUnlink({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const unlink = async () => {
    if (!window.confirm(`Gỡ đăng nhập một lần của ${name}? Các phiên mở bằng SSO bị đăng xuất. Lần đăng nhập SSO sau sẽ gắn lại theo email.`)) return;
    try { await api(`/admin/users/${id}/sso-unlink`, { body: {} }); toast.show('Đã gỡ đăng nhập một lần'); router.refresh(); }
    catch (e: any) { toast.show(e.message); }
  };
  return <><button className="btn btn-text btn-sm" onClick={() => void unlink()} aria-label={`Gỡ đăng nhập một lần của ${name}`}>Gỡ</button>{toast.node}</>;
}
