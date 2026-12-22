import { dateTime, vnd } from '@lms/ui/format';
import { serverApiPaged } from '@/lib/server';
import { ListFilter, Pager } from '@/components/Pager';
import { PageHead } from '@/components/PageHead';

export const metadata = { title: 'Hóa đơn điện tử' };

export default async function Invoices({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const { rows: xs, total } = await serverApiPaged<any>(`/admin/invoices${qs ? `?${qs}` : ''}`);
  return (
    <div className="page">
      <PageHead title="Hóa đơn điện tử" sub={`Hóa đơn được xuất tự động sau khi đơn hàng thanh toán, qua hàng đợi nền.${(process.env.INVOICE_PROVIDER ?? 'mock') === 'mock' ? ' Đang dùng nhà cung cấp giả lập.' : ''}`} />
      <ListFilter sp={sp} placeholder="Số hóa đơn, mã đơn hoặc tên người mua" keep={['status']} />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Số hóa đơn</th><th>Đơn hàng</th><th>Người mua</th><th>Mã số thuế</th><th className="right">Tổng tiền</th><th>Trạng thái</th><th>Mã tra cứu</th><th>Xuất lúc</th></tr></thead>
          <tbody>
            {xs.map((i) => (
              <tr key={i.id}>
                <td className="strong num">{i.number ?? 'Chưa có số'}</td>
                <td className="num small">{i.order?.code}</td>
                <td className="small">{i.buyerName}</td>
                <td className="num small">{i.buyerTaxCode || <span className="muted">Cá nhân</span>}</td>
                <td className="right num">{vnd(i.totalVnd)}
                  {Number(i.discountVnd) > 0 && <div className="tiny muted nowrap">chiết khấu {vnd(i.discountVnd)}</div>}
                  <div className="tiny muted nowrap">{i.vatRate === 'KCT' ? 'Không chịu thuế' : `Thuế GTGT ${i.vatRate}%${i.vatVnd != null ? `: ${vnd(i.vatVnd)}` : ''}`}</div></td>
                <td>{i.status === 'ISSUED' ? <span className="tag tag-ok">Đã xuất</span> : i.status === 'FAILED' ? <span className="tag tag-bad">Lỗi</span> : i.status === 'CANCELLED' ? <span className="tag">Đã hủy</span> : <span className="tag tag-warn">Chờ xuất</span>}
                  {i.error && i.status === 'FAILED' && <div className="tiny" style={{ color: 'var(--bad)' }}>{i.error}</div>}
                  {i.status === 'CANCELLED' && i.cancelReason && <div className="tiny muted">{i.cancelReason}</div>}</td>
                <td className="num small">{i.lookupCode}</td>
                <td className="small muted">{dateTime(i.issuedAt)}</td>
              </tr>
            ))}
            {!xs.length && <tr><td colSpan={8} className="empty">Chưa có hóa đơn nào.</td></tr>}
          </tbody>
        </table>
        <Pager base="/invoices" sp={sp} total={total} />
      </div>
    </div>
  );
}
