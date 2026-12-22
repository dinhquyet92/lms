import { vnd } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { BundleEditor } from './BundleEditor';

export const metadata = { title: 'Combo khóa học' };

export default async function Bundles() {
  const me = await getMe();
  const [bs, courses] = await Promise.all([serverApi<any[]>('/admin/bundles'), serverApi<any[]>('/admin/sellable-courses')]);
  const paid = courses.filter((c) => c.accessMode === 'PAID').map((c) => ({ slug: c.slug, title: c.title, priceVnd: Number(c.priceVnd) }));
  const admin = me?.role === 'ADMIN';
  return (
    <div className="page">
      <PageHead title="Combo khóa học" sub="Nhiều khóa bán chung một giá. Giá combo được chia cho từng khóa theo giá niêm yết để hóa đơn, báo cáo theo khóa và hoàn tiền khớp nhau."
        actions={admin ? <BundleEditor courses={paid} /> : null} />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Combo</th><th>Khóa trong combo</th><th className="right">Giá combo</th><th className="right">Mua lẻ</th><th className="right">Đã bán</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>
            {bs.map((b) => (
              <tr key={b.id}>
                <td><span className="strong">{b.title}</span><div className="tiny muted mono">/combo/{b.slug}</div></td>
                <td className="small" style={{ maxWidth: 300 }}>{b.courses.map((c: any) => <div key={c.slug}>{c.title}{!c.onSale && <span className="tag tag-warn" style={{ marginLeft: 6 }}>ngừng bán lẻ</span>}</div>)}</td>
                <td className="right num strong">{vnd(b.priceVnd)}</td>
                <td className="right num small">{vnd(b.listTotalVnd)}<div className="tiny" style={{ color: 'var(--ok)' }}>giảm {vnd(Number(b.listTotalVnd) - Number(b.priceVnd))}</div></td>
                <td className="right num">{b.sold}</td>
                <td>{b.published ? (b.courses.every((c: any) => c.onSale) ? <span className="tag tag-ok">Đang bán</span> : <span className="tag tag-warn">Tạm ẩn: có khóa ngừng bán</span>) : <span className="tag">Nháp</span>}</td>
                <td className="right">{admin && <BundleEditor courses={paid} bundle={b} />}</td>
              </tr>
            ))}
            {!bs.length && <tr><td colSpan={7} className="empty">Chưa có combo.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
