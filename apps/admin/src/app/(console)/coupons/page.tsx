import { date, vnd } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { CouponEditor } from './CouponEditor';

export const metadata = { title: 'Mã giảm giá' };

const STATE: Record<string, [string, string]> = { on: ['Đang dùng', 'ok'], off: ['Đã tắt', ''], expired: ['Hết hạn', ''], scheduled: ['Chưa tới ngày', 'warn'], used_up: ['Hết lượt', 'warn'] };

export default async function Coupons() {
  const me = await getMe();
  const [cs, courses] = await Promise.all([serverApi<any[]>('/admin/coupons'), serverApi<any[]>('/admin/sellable-courses')]);
  const paid = courses.filter((c) => c.accessMode === 'PAID').map((c) => ({ slug: c.slug, title: c.title }));
  return (
    <div className="page">
      <PageHead title="Mã giảm giá" sub="Mã giảm theo phần trăm hoặc số tiền cố định, có thể giới hạn theo khóa, đơn tối thiểu, thời gian và số lượt. Mỗi thay đổi được ghi nhật ký."
        actions={me ? <CouponEditor courses={paid} /> : null} />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Mã</th><th>Giảm</th><th>Áp dụng</th><th>Thời gian</th><th className="right">Đã dùng</th><th className="right">Đã giảm</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>
            {cs.map((c) => {
              const [label, tone] = STATE[c.state];
              return (
                <tr key={c.id}>
                  <td><span className="strong mono">{c.code}</span>{c.note && <div className="tiny muted" style={{ maxWidth: 220 }}>{c.note}</div>}</td>
                  <td className="nowrap">{c.amountOffVnd ? vnd(c.amountOffVnd) : `${c.percentOff}%`}{Number(c.minOrderVnd) > 0 && <div className="tiny muted">đơn từ {vnd(c.minOrderVnd)}</div>}</td>
                  <td className="small" style={{ maxWidth: 240 }}>{c.courses.length ? c.courses.map((x: any) => x.title).join(', ') : <span className="muted">Mọi khóa bán lẻ</span>}</td>
                  <td className="small nowrap">{c.startsAt ? `Từ ${date(c.startsAt)}` : ''}{c.startsAt && c.expiresAt ? <br /> : null}{c.expiresAt ? `Đến ${date(c.expiresAt)}` : !c.startsAt ? <span className="muted">Không giới hạn</span> : ''}</td>
                  <td className="right num small">{c.redeemedCount}{c.maxRedemptions != null ? ` / ${c.maxRedemptions}` : ''}<div className="tiny muted">{c.paidOrders} đơn đã trả{c.pendingOrders ? `, ${c.pendingOrders} chờ` : ''}</div><div className="tiny muted">mỗi người {c.maxPerUser} lượt</div></td>
                  <td className="right num small">{vnd(c.discountGivenVnd)}</td>
                  <td><span className={`tag${tone ? ` tag-${tone}` : ''}`}>{label}</span></td>
                  <td className="right"><CouponEditor courses={paid} coupon={c} /></td>
                </tr>
              );
            })}
            {!cs.length && <tr><td colSpan={8} className="empty">Chưa có mã giảm giá.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
