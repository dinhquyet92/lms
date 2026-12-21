'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ROLE_LABEL } from '@lms/ui/format';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

export function RoleSelect({ id, role, name }: { id: string; role: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState(role);
  const change = async (next: string) => {
    if (!window.confirm(`Đổi vai trò thành ${ROLE_LABEL[next]}? Người này sẽ bị đăng xuất khỏi mọi thiết bị.`)) return;
    try { await api(`/admin/users/${id}/role`, { method: 'PATCH', body: { role: next } }); setV(next); toast.show('Đã đổi vai trò'); router.refresh(); }
    catch (e: any) { toast.show(e.message); }
  };
  return <><select aria-label={`Vai trò của ${name}`} className="input input-sm" style={{ width: 170 }} value={v} onChange={(e) => change(e.target.value)}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>{toast.node}</>;
}
