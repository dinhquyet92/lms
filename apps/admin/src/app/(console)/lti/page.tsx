import { PageHead } from '@/components/PageHead';
import { serverApi } from '@/lib/server';
import { Lti } from './Lti';

export const metadata = { title: 'Kết nối LTI' };

export default async function LtiPage() {
  const d = await serverApi('/admin/lti');
  return (
    <div className="page" style={{ maxWidth: 1180 }}>
      <PageHead title="Kết nối LTI 1.3" sub="Cho Moodle, Canvas, Blackboard, Brightspace mở khóa học của hệ thống ngay trong lớp học của họ, nhận điểm về sổ điểm của lớp và đồng bộ danh sách học viên." />
      <Lti data={d} />
    </div>
  );
}
