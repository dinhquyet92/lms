import Link from 'next/link';
import { dateTime, vnd } from '@lms/ui/format';
import { serverApi, serverApiPaged } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { Pager } from '@/components/Pager';
import { MatchButton } from './MatchButton';

export const metadata = { title: 'Giao dịch ngân hàng' };
const ST: Record<string, [string, string]> = { MATCHED: ['Đã khớp', 'ok'], UNMATCHED: ['Chưa khớp', 'bad'], IGNORED: ['Bỏ qua', ''] };

export default async function Bank({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const [{ rows, total }, hook] = await Promise.all([serverApiPaged<any>(`/admin/bank-transactions${qs ? `?${qs}` : ''}`), serverApi<{ enabled: boolean; path: string }>('/admin/bank-webhook')]);
  const link = (s: string) => `/bank${s ? `?status=${s}` : ''}`;
  return (
    <div className="page">
      <PageHead title="Giao dịch ngân hàng" sub="Tiền về tài khoản nhận được SePay báo qua webhook. Nội dung có mã đơn và đúng số tiền thì đơn được ghi nhận ngay; không khớp thì kế toán gắn tay vào đơn (người thứ hai duyệt như thường lệ)." />
      {!hook.enabled && <div className="notice notice-warn" style={{ marginBottom: 16 }}>Chưa bật đối chiếu tự động: đặt BANK_WEBHOOK_KEY cho API và khai báo webhook {hook.path} trong SePay (xem hướng dẫn cài đặt, mục Chuyển khoản tự động). Đơn chuyển khoản vẫn xác nhận tay ở mục Đơn hàng.</div>}
      <div className="toolbar"><div className="seg">{[['', 'Tất cả'], ['UNMATCHED', 'Chưa khớp'], ['MATCHED', 'Đã khớp'], ['IGNORED', 'Bỏ qua']].map(([v, l]) => <Link key={v} className={(sp.status ?? '') === v ? 'on' : ''} href={link(v)}>{l}</Link>)}</div></div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Thời điểm</th><th className="right">Số tiền</th><th>Nội dung chuyển khoản</th><th>Mã giao dịch</th><th>Kết quả</th><th /></tr></thead>
          <tbody>
            {rows.map((t) => {
              const [label, tone] = ST[t.status] ?? [t.status, ''];
              return (
                <tr key={t.id}>
                  <td className="small nowrap">{dateTime(t.txnAt)}<div className="tiny muted">{t.provider}</div></td>
                  <td className="right num strong">{vnd(t.amountVnd)}</td>
                  <td className="small" style={{ maxWidth: 280, wordBreak: 'break-word' }}>{t.content}</td>
                  <td className="small mono">{t.bankRef ?? t.providerTxnId}</td>
                  <td><span className={`tag${tone ? ` tag-${tone}` : ''}`}>{label}</span>
                    {t.order && <div className="tiny"><Link href={`/orders?q=${t.order.code}`}>{t.order.code}</Link></div>}
                    {t.note && <div className="tiny muted" style={{ maxWidth: 260 }}>{t.note}</div>}</td>
                  <td className="right">{t.status === 'UNMATCHED' && <MatchButton id={t.id} amount={vnd(t.amountVnd)} />}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6} className="empty">Chưa có giao dịch.</td></tr>}
          </tbody>
        </table>
        <Pager base="/bank" sp={sp} total={total} />
      </div>
    </div>
  );
}
