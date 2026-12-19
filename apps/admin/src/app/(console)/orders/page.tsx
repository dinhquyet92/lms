import Link from 'next/link';
import { dateTime, METHOD_LABEL, ORDER_STATUS, vnd } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { ActionButton } from '@/components/ui';
import { RefundButton } from './RefundButton';

export const metadata = { title: 'Đơn hàng' };
const FILTERS: [string, string][] = [['', 'Tất cả'], ['PENDING', 'Chờ thanh toán'], ['PAID', 'Đã thanh toán'], ['EXPIRED', 'Hết hạn'], ['REFUNDED', 'Đã hoàn tiền']];

export default async function Orders({ searchParams }: { searchParams: Promise<{ status?: string; method?: string }> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as any).toString();
  const os: any[] = await serverApi(`/admin/orders${qs ? `?${qs}` : ''}`);
  const link = (p: Record<string, string>) => { const q = new URLSearchParams({ ...sp, ...p } as any); [...q.keys()].forEach((k) => !q.get(k) && q.delete(k)); return `/orders${q.toString() ? `?${q}` : ''}`; };
  return (
    <div className="page">
      <PageHead title="Đơn hàng" sub="Đơn VNPay được ghi nhận qua IPN có chữ ký. Đơn chuyển khoản cần kế toán đối chiếu sao kê rồi xác nhận." />
      <div className="toolbar">
        <div className="seg">{FILTERS.map(([v, l]) => <Link key={v} className={(sp.status ?? '') === v ? 'on' : ''} href={link({ status: v })}>{l}</Link>)}</div>
        <div className="seg">{[['', 'Mọi cách'], ['VNPAY', 'VNPay'], ['BANK_TRANSFER', 'Chuyển khoản']].map(([v, l]) => <Link key={v} className={(sp.method ?? '') === v ? 'on' : ''} href={link({ method: v })}>{l}</Link>)}</div>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Mã đơn</th><th>Khách hàng</th><th>Khóa học</th><th className="right">Số tiền</th><th>Trạng thái</th><th>Hóa đơn</th><th /></tr></thead>
          <tbody>
            {os.map((o) => {
              const [label, tone] = ORDER_STATUS[o.status];
              return (
                <tr key={o.id}>
                  <td><span className="strong num">{o.code}</span><div className="tiny muted">{dateTime(o.createdAt)}</div></td>
                  <td>{o.user.fullName}<div className="tiny muted">{o.user.email}</div></td>
                  <td className="small" style={{ maxWidth: 200 }}>{o.course}</td>
                  <td className="right num"><span className="strong nowrap">{vnd(o.totalVnd)}</span><div className="tiny muted nowrap">{METHOD_LABEL[o.method]}</div>{Number(o.discountVnd) > 0 && <div className="tiny muted nowrap">giảm {vnd(o.discountVnd)}</div>}</td>
                  <td><span className={`tag${tone ? ` tag-${tone}` : ''}`}>{label}</span>{o.status === 'PENDING' && o.expiresAt && <div className="tiny muted">hết hạn {dateTime(o.expiresAt)}</div>}</td>
                  <td className="small">{o.invoice ? <>{o.invoice.number ?? 'Đang xuất'}<div className="tiny muted">{o.invoice.status === 'ISSUED' ? 'Đã xuất' : o.invoice.status === 'FAILED' ? 'Lỗi' : 'Chờ'}</div></> : <span className="muted">Chưa có</span>}</td>
                  <td className="right nowrap">
                    {o.method === 'BANK_TRANSFER' && ['PENDING', 'EXPIRED'].includes(o.status) && (
                      <ActionButton path={`/admin/orders/${o.id}/confirm-transfer`} body={{ note: 'Đã đối chiếu sao kê' }} className="btn btn-ok btn-sm" label="Xác nhận nhận tiền"
                        confirmText={`Xác nhận đã nhận ${vnd(o.totalVnd)} cho đơn ${o.code}? Khách được mở khóa học ngay.`} done="Đã xác nhận, khóa học đã mở cho khách" />
                    )}
                    {o.status === 'PAID' && <RefundButton id={o.id} code={o.code} total={vnd(o.totalVnd)} />}
                  </td>
                </tr>
              );
            })}
            {!os.length && <tr><td colSpan={7} className="empty">Không có đơn nào.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
