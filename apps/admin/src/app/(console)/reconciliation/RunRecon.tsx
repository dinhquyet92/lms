'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui';

export function RunRecon({ today }: { today: string }) {
  const router = useRouter();
  const toast = useToast();
  const [d, setD] = useState(today);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { const r: any = await api('/admin/reconciliation', { body: { date: d } }); toast.show(`Đã đối soát ${r.checked} đơn, ${r.mismatched} lệch`); router.refresh(); }
    catch (e: any) { toast.show(e.message); } finally { setBusy(false); }
  };
  return <div className="row"><input type="date" aria-label="Ngày cần đối soát" className="input input-sm" style={{ width: 170 }} value={d} max={today} onChange={(e) => setD(e.target.value)} /><button className="btn" disabled={busy} onClick={run}>Đối soát ngày này</button>{toast.node}</div>;
}
