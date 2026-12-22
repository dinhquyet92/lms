import { redirect } from 'next/navigation';
import { getSession, serverApi, SITE_URL, STAFF, trySafe } from '@/lib/server';
import { Sidebar } from '@/components/Sidebar';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { user: me, mfa } = await getSession();
  if (!me || !STAFF.includes(me.role as any)) redirect('/login');
  // Chưa qua bước xác thực hai lớp (bắt buộc với nhân viên khi chạy thật): bật hoặc nhập mã trước
  if (mfa && !mfa.verified && (mfa.required || mfa.enabled)) redirect('/security');
  // Số việc đang chờ, hiện cạnh mục menu
  const d = me.role === 'ORG_MANAGER' ? null : await trySafe(serverApi('/admin/dashboard'));
  const badges: Record<string, number> = d ? { qa: d.unansweredQuestions, reviews: d.toGrade ?? 0, privacy: d.openDataRequests, reconciliation: d.lastReconciliation?.mismatched ?? 0, bank: d.unmatchedBank ?? 0, orders: (d.pendingTransfers ?? 0) } : {};
  return (
    <div className="shell">
      <a href="#main" className="skip-link">Bỏ qua tới nội dung chính</a>
      <Sidebar me={me} siteUrl={SITE_URL} badges={badges} />
      <main className="main" id="main" tabIndex={-1}>{children}</main>
    </div>
  );
}
