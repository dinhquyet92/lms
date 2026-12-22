import Link from 'next/link';
import { dateTime, METHOD_LABEL, ORDER_STATUS, vnd } from '@lms/ui/format';
import { getSession, serverApiPaged } from '@/lib/server';
import { ListFilter, Pager } from '@/components/Pager';
import { PageHead } from '@/components/PageHead';
import { RefundButton } from './RefundButton';
import { TransferButtons } from './TransferButtons';

export const metadata = { title: 'Đơn hàng' };
const FILTERS: [string, string][] = [['', 'Tất cả'], ['PENDING', 'Chờ thanh toán'], ['PAID', 'Đã thanh toán'], ['EXPIRED', 'Hết hạn'], ['CANCELLED', 'Đã hủy'], ['REFUNDED', 'Đã hoàn tiền']];

export default async function Orders({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as any).toString();
  const [{ rows: os, total }, { user: me }] = await Promise.all([serverApiPaged<any>(`/admin/orders${qs ? `?${qs}` : ''}`), getSession()]);
  const link = (p: Record<string, string>) => { const q = new URLSearchParams({ ...sp, page: '', ...p } as any); [...q.keys()].forEach((k) => !q.get(k) && q.delete(k)); return `/orders${q.toString() ? `?${q}` : ''}`; };
  return (
    <div className="page">
      <PageHead title="Đơn hàng" sub="Đơn VNPay được ghi nhận qua IPN có chữ ký. Đơn chuyển khoản: một người ghi nhận số tiền và mã giao dịch trên sao kê, một người khác duyệt." />
      <div className="toolbar">
        <div className="seg">{FILTERS.map(([v, l]) => <Link key={v} className={(sp.status ?? '') === v ? 'on' : ''} href={link({ status: v })}>{l}</Link>)}</div>
        <div className="seg">{[['', 'Mọi cách'], ['VNPAY', 'VNPay'], ['BANK_TRANSFER', 'Chuyển khoản']].map(([v, l]) => <Link key={v} className={(sp.method ?? '') === v ? 'on' : ''} href={link({ method: v })}>{l}</Link>)}</div>
        <div className="seg">
          <Link className={sp.awaiting === '1' ? 'on' : ''} href={link({ awaiting: sp.awaiting === '1' ? '' : '1', duplicate: '' })}>Chờ duyệt chuyển khoản</Link>
          <Link className={sp.duplicate === '1' ? 'on' : ''} href={link({ duplicate: sp.duplicate === '1' ? '' : '1', awaiting: '' })}>Thu trùng cần hoàn</Link>
        </div>
      </div>
      <ListFilter sp={sp} placeholder="Mã đơn hoặc email khách" keep={['status', 'method', 'awaiting', 'duplicate']} />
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
                  <td className="small" style={{ maxWidth: 220 }}>{o.course}{o.bundleId && <div><span className="tag">Combo</span></div>}{o.retryOfCode && <div className="tiny muted">thanh toán lại đơn {o.retryOfCode}</div>}</td>
                  <td className="right num"><span className="strong nowrap">{vnd(o.totalVnd)}</span><div className="tiny muted nowrap">{METHOD_LABEL[o.method]}</div>{Number(o.discountVnd) > 0 && <div className="tiny muted nowrap">giảm {vnd(o.discountVnd)}</div>}</td>
                  <td><span className={`tag${tone ? ` tag-${tone}` : ''}`}>{label}</span>{o.status === 'PENDING' && o.expiresAt && <div className="tiny muted">hết hạn {dateTime(o.expiresAt)}</div>}
                    {o.status === 'CANCELLED' && o.cancelReason && <div className="tiny muted">{o.cancelReason}</div>}
                    {o.duplicateOfCode && o.status === 'PAID' && <div><span className="tag tag-bad" title={`Khách đã có quyền học từ ${o.duplicateOfCode}`}>Thu trùng, cần hoàn</span></div>}</td>
                  <td className="small">{o.invoice ? <>{o.invoice.number ?? 'Đang xuất'}<div className="tiny muted">{({ ISSUED: 'Đã xuất', FAILED: 'Lỗi', CANCELLED: 'Đã hủy', PENDING: 'Chờ' } as Record<string, string>)[o.invoice.status]}</div></> : <span className="muted">Chưa có</span>}</td>
                  <td className="right nowrap">
                    {o.method === 'BANK_TRANSFER' && ['PENDING', 'EXPIRED', 'CANCELLED'].includes(o.status) && me && <TransferButtons o={o} meId={me.id} />}
                    {o.status === 'PAID' && Number(o.totalVnd) > 0 && <RefundButton id={o.id} code={o.code} total={vnd(o.totalVnd)} />}
                  </td>
                </tr>
              );
            })}
            {!os.length && <tr><td colSpan={7} className="empty">Không có đơn nào.</td></tr>}
          </tbody>
        </table>
        <Pager base="/orders" sp={sp} total={total} />
      </div>
    </div>
  );
}
