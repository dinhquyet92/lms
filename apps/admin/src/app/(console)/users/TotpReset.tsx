'use client';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

/** Đặt lại xác thực hai lớp cho nhân viên mất hay đổi điện thoại. */
export function TotpReset({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const reset = async () => {
    if (!window.confirm(`Đặt lại xác thực hai lớp của ${name}? Người này bị đăng xuất khỏi mọi thiết bị và phải bật lại bằng điện thoại mới.`)) return;
    try { await api(`/admin/users/${id}/totp-reset`, { body: {} }); toast.show('Đã đặt lại xác thực hai lớp'); router.refresh(); }
    catch (e: any) { toast.show(e.message); }
  };
  return <><button className="btn btn-text btn-sm" onClick={() => void reset()} aria-label={`Đặt lại xác thực hai lớp của ${name}`}>Đặt lại</button>{toast.node}</>;
}
