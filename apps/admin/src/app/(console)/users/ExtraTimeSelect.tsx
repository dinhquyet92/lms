'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

const OPTIONS: [number, string][] = [[0, 'Không'], [25, '+25%'], [50, '+50%'], [100, 'Gấp đôi'], [200, 'Gấp ba']];

/** Cộng thêm thời gian làm bài kiểm tra tính giờ cho người học cần hỗ trợ tiếp cận. */
export function ExtraTimeSelect({ id, value, name }: { id: string; value: number; name: string }) {
  const toast = useToast();
  const [v, setV] = useState(value);
  const change = async (next: number) => {
    try { await api(`/admin/users/${id}/extra-time`, { method: 'PATCH', body: { percent: next } }); setV(next); toast.show(next ? `Đã cộng thêm thời gian cho ${name}` : `Đã bỏ thời gian cộng thêm của ${name}`); }
    catch (e: any) { toast.show(e.message); }
  };
  return <><select aria-label={`Thời gian làm bài cộng thêm của ${name}`} className="input input-sm" style={{ width: 110 }} value={v} onChange={(e) => change(Number(e.target.value))}>{OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>{toast.node}</>;
}
