import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AlertTriangle, ArrowRight, Building2, Clock, Film, MessageSquare, ShieldCheck, TrendingUp, Users, Wallet } from 'lucide-react';
import { date, vnd } from '@lms/ui/format';
import { getMe, serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';

export const metadata = { title: 'Tổng quan' };

const short = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} tỷ` : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} tr` : vnd(n));

export default async function Dashboard() {
  const me = (await getMe())!;
  if (me.role === 'ORG_MANAGER') redirect('/projects');
  const d = await serverApi('/admin/dashboard');
  const days: { day: string; revenueVnd: number; orders: number }[] = d.revenue30d;
  const max = Math.max(1, ...days.map((x) => x.revenueVnd));
  const total30 = days.reduce((a, x) => a + x.revenueVnd, 0);
  const orders30 = days.reduce((a, x) => a + x.orders, 0);
  const src = d.enrollmentsBySource as Record<string, number>;
  const totalEnroll = Object.values(src).reduce((a, b) => a + b, 0);
  const finance = ['ADMIN', 'ACCOUNTANT'].includes(me.role);
  const content = ['ADMIN', 'INSTRUCTOR'].includes(me.role);

  const alerts = [
    finance && d.pendingTransfers > 0 && { href: '/orders?status=PENDING', icon: Clock, tone: 'warn', t: `${d.pendingTransfers} đơn chuyển khoản chờ xác nhận`, s: 'Đối chiếu sao kê ngân hàng rồi xác nhận để mở khóa học cho khách' },
    finance && d.lastReconciliation?.mismatched > 0 && { href: '/reconciliation', icon: AlertTriangle, tone: 'bad', t: `${d.lastReconciliation.mismatched} giao dịch lệch khi đối soát ngày ${d.lastReconciliation.forDate}`, s: 'Cần kiểm tra với VNPay' },
    finance && d.awaitingApproval > 0 && { href: '/orders?awaiting=1', icon: Clock, tone: 'warn', t: `${d.awaitingApproval} khoản chuyển khoản đã ghi nhận, chờ người thứ hai duyệt`, s: 'Người ghi nhận không tự duyệt được' },
    finance && d.unmatchedBank > 0 && { href: '/bank?status=UNMATCHED', icon: AlertTriangle, tone: 'bad', t: `${d.unmatchedBank} khoản tiền về chưa khớp đơn`, s: 'Nội dung chuyển khoản thiếu mã đơn hoặc sai số tiền: gắn tay vào đơn hoặc liên hệ khách' },
    finance && d.duplicatePaid > 0 && { href: '/orders?duplicate=1', icon: AlertTriangle, tone: 'bad', t: `${d.duplicatePaid} đơn thu trùng cần hoàn tiền`, s: 'Khách đã có quyền học khóa này từ đơn khác' },
    me.role === 'ADMIN' && d.unpaidProjects > 0 && { href: '/projects', icon: Clock, tone: 'warn', t: `${d.unpaidProjects} dự án doanh nghiệp chạy quá 30 ngày chưa ghi nhận thanh toán hợp đồng`, s: 'Đối chiếu với kế toán rồi đánh dấu trong trang dự án' },
    content && d.unansweredQuestions > 0 && { href: '/qa', icon: MessageSquare, tone: 'brand', t: `${d.unansweredQuestions} câu hỏi của học viên chưa được trả lời`, s: 'Trả lời trong 24 giờ giúp học viên không bỏ dở' },
    content && d.mediaProcessing > 0 && { href: '/media', icon: Film, tone: 'brand', t: `${d.mediaProcessing} video đang chuyển mã`, s: 'Video sẵn sàng sau vài phút' },
    me.role === 'ADMIN' && d.queue && !d.queue.workerOk && { href: '/system', icon: AlertTriangle, tone: 'bad', t: 'Worker không chạy', s: 'Khách trả tiền xong chưa được mở khóa học, email và hóa đơn chưa gửi' },
    me.role === 'ADMIN' && d.queue?.dead > 0 && { href: '/system', icon: AlertTriangle, tone: 'bad', t: `${d.queue.dead} việc nền lỗi hết số lần thử`, s: 'Xem lỗi rồi bấm Chạy lại' },
    me.role === 'ADMIN' && d.openDataRequests > 0 && { href: '/privacy', icon: ShieldCheck, tone: 'warn', t: `${d.openDataRequests} yêu cầu xóa dữ liệu cá nhân`, s: 'Luật bảo vệ dữ liệu cá nhân yêu cầu xử lý đúng hạn' },
  ].filter(Boolean) as any[];

  return (
    <div className="page">
      <PageHead title={`Xin chào, ${me.fullName}`} sub="Tình hình hệ thống hôm nay" />
      <div className="kpis">
        {finance && <div className="kpi"><span><Wallet size={15} />Doanh thu 30 ngày</span><b>{short(total30)}</b><small>{orders30} đơn đã thanh toán</small></div>}
        {finance && <div className="kpi"><span><TrendingUp size={15} />Tổng doanh thu</span><b>{short(Number(d.revenueVnd))}</b><small>{d.paidOrders} đơn từ khi mở bán</small></div>}
        <div className="kpi"><span><Users size={15} />Người học</span><b>{d.learners}</b><small>{totalEnroll} lượt ghi danh</small></div>
        <div className="kpi"><span><Building2 size={15} />Dự án doanh nghiệp</span><b>{d.activeProjects}</b><small>đang hoạt động</small></div>
        {!finance && <div className="kpi"><span><MessageSquare size={15} />Hỏi đáp chờ trả lời</span><b>{d.unansweredQuestions}</b><small>câu hỏi</small></div>}
        {!finance && <div className="kpi"><span><Film size={15} />Video đang xử lý</span><b>{d.mediaProcessing}</b><small>video</small></div>}
      </div>

      <div className="grid-2">
        {finance ? (
          <div className="card card-pad">
            <div className="spread"><h3>Doanh thu 30 ngày</h3><span className="small muted">{date(days[0].day)} đến {date(days[days.length - 1].day)}</span></div>
            <div className="chart" role="img" aria-label="Biểu đồ doanh thu theo ngày">
              {days.map((x) => (
                <div key={x.day} className={`col${x.revenueVnd ? '' : ' zero'}`} title={`${date(x.day)}: ${vnd(x.revenueVnd)}, ${x.orders} đơn`}>
                  <i style={{ height: `${(x.revenueVnd / max) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="chart-axis"><span>{date(days[0].day)}</span><span>{date(days[15].day)}</span><span>Hôm nay</span></div>
          </div>
        ) : (
          <div className="card card-pad">
            <h3>Nguồn ghi danh</h3>
            <div className="stack" style={{ marginTop: 16 }}>
              {Object.entries(src).map(([k, v]) => (
                <div key={k}><div className="spread small"><span>{({ FREE: 'Tự đăng ký khóa miễn phí', PURCHASE: 'Mua khóa học', PROJECT: 'Doanh nghiệp cấp', ACTIVATION_CODE: 'Mã kích hoạt', MANUAL: 'Cấp tay', LTI: 'Mở từ Moodle, Canvas (LTI)' } as any)[k] ?? k}</span><b>{v}</b></div><div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${(v / Math.max(1, totalEnroll)) * 100}%` }} /></div></div>
              ))}
            </div>
          </div>
        )}
        <div className="card card-pad">
          <h3>Việc cần làm</h3>
          {alerts.length ? alerts.map((a) => (
            <Link key={a.href} href={a.href} className="alert-row">
              <span className="ic" style={{ background: `var(--${a.tone === 'brand' ? 'brand' : a.tone}-soft)`, color: `var(--${a.tone})` }}><a.icon size={16} /></span>
              <span className="grow"><span className="t strong small">{a.t}</span><br /><span className="tiny muted">{a.s}</span></span>
              <ArrowRight size={16} className="muted" />
            </Link>
          )) : <p className="muted small" style={{ marginTop: 12 }}>Không có việc nào đang chờ.</p>}
        </div>
      </div>

      <div className="grid-half" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-head spread"><h3>Khóa học nhiều học viên nhất</h3>{content && <Link className="small" href="/courses">Tất cả khóa học</Link>}</div>
          <table className="table"><tbody>
            {d.topCourses.map((c: any, i: number) => <tr key={c.title}><td className="muted num" style={{ width: 32 }}>{i + 1}</td><td>{c.title}</td><td className="right num strong">{c.enrollments}</td></tr>)}
          </tbody></table>
        </div>
        {finance && (
          <div className="card">
            <div className="card-head"><h3>Nguồn ghi danh</h3></div>
            <div className="card-body stack">
              {Object.entries(src).map(([k, v]) => (
                <div key={k}><div className="spread small"><span>{({ FREE: 'Tự đăng ký khóa miễn phí', PURCHASE: 'Mua khóa học', PROJECT: 'Doanh nghiệp cấp', ACTIVATION_CODE: 'Mã kích hoạt', MANUAL: 'Cấp tay', LTI: 'Mở từ Moodle, Canvas (LTI)' } as any)[k] ?? k}</span><b>{v}</b></div><div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${(v / Math.max(1, totalEnroll)) * 100}%` }} /></div></div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
