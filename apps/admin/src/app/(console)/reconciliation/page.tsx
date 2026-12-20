import { dateTime, ORDER_STATUS, vnd } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { RunRecon } from './RunRecon';
import { ActionButton } from '@/components/ui';

export const metadata = { title: 'Đối soát VNPay' };

export default async function Recon() {
  const runs: any[] = await serverApi('/admin/reconciliation');
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return (
    <div className="page">
      <PageHead title="Đối soát VNPay" sub="Mỗi sáng hệ thống tra từng đơn VNPay của ngày hôm trước ở phía cổng (querydr) và so với trạng thái trong LMS." actions={<RunRecon today={today} />} />
      <div className="stack">
        {runs.map((r) => (
          <div className="card" key={r.id}>
            <div className="card-head">
              <div><h3>Ngày {r.forDate.split('-').reverse().join('/')}</h3><div className="tiny muted">Chạy lúc {dateTime(r.createdAt)}</div></div>
              <div className="row-sm"><span className="tag">{r.checked} đơn</span><span className="tag tag-ok">{r.matched} khớp</span>{r.mismatched > 0 ? <span className="tag tag-bad">{r.mismatched} lệch</span> : <span className="tag tag-ok">Không lệch</span>}</div>
            </div>
            {r.mismatched > 0 && (
              <table className="table">
                <thead><tr><th>Mã đơn</th><th>Trạng thái LMS</th><th>Phía VNPay</th><th className="right">Số tiền</th><th>Vấn đề</th><th /></tr></thead>
                <tbody>
                  {(r.details as any[]).map((d) => (
                    <tr key={d.code}><td className="num strong">{d.code}</td><td>{ORDER_STATUS[d.lmsStatus]?.[0] ?? d.lmsStatus}</td><td>{d.gatewayFound ? (d.gatewaySuccess ? 'Thành công' : 'Không thành công') : 'Không có giao dịch'}</td><td className="right num">{vnd(d.amountVnd)}</td><td className="small" style={{ color: 'var(--bad)' }}>{d.issue}</td>
                      <td className="right">{d.id && d.gatewaySuccess && !['PAID', 'REFUNDED'].includes(d.lmsStatus) && (
                        <ActionButton path={`/admin/orders/${d.id}/resolve-from-gateway`} className="btn btn-sm" label="Ghi nhận theo VNPay"
                          confirmText={`Tra lại VNPay và ghi nhận thanh toán cho đơn ${d.code} nếu cổng xác nhận đã trừ tiền?`} done="Đã ghi nhận thanh toán, khách đã được mở khóa học" />
                      )}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
        {!runs.length && <div className="card empty"><h4>Chưa có lần đối soát nào</h4>Chọn ngày và bấm Đối soát.</div>}
      </div>
      {process.env.VNPAY_MODE !== 'sandbox' && process.env.VNPAY_MODE !== 'production' && (
        <p className="small muted" style={{ marginTop: 16 }}>Đang dùng sổ giao dịch giả lập của cổng VNPay. Khi có mã TMN và khóa bí mật sandbox, đặt VNPAY_MODE=sandbox để tra thật.</p>
      )}
    </div>
  );
}
