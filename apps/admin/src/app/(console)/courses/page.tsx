import Link from 'next/link';
import { CourseArt } from '@lms/ui/art';
import { MODE_LABEL, relTime, vnd } from '@lms/ui/format';
import { serverApi } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { categoryIcon } from '@/components/categoryIcon';
import { NewCourse } from './NewCourse';

export const metadata = { title: 'Khóa học' };

export default async function Courses() {
  const cs: any[] = await serverApi('/admin/courses');
  return (
    <div className="page">
      <PageHead title="Khóa học" sub={`${cs.length} khóa học. Nội dung sửa ở bản nháp, học viên chỉ thấy sau khi xuất bản.`} actions={<NewCourse />} />
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Khóa học</th><th>Trạng thái</th><th>Hình thức</th><th className="right">Bài học</th><th className="right">Học viên</th><th>Cập nhật</th></tr></thead>
          <tbody>
            {cs.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link href={`/courses/${c.id}`} className="row" style={{ color: 'var(--ink)', flexWrap: 'nowrap' }}>
                    <span className="thumb-sm"><CourseArt slug={c.slug} color={c.coverColor} icon={categoryIcon(c.category)} /></span>
                    <span><span className="strong">{c.title}</span><br /><span className="tiny muted">{c.category} · {c.instructor}</span></span>
                  </Link>
                </td>
                <td>
                  {c.status === 'PUBLISHED' ? <span className="tag tag-ok">Đang bán · bản {c.version}</span> : <span className="tag">Bản nháp</span>}
                  {c.hasDraftChanges && c.status === 'PUBLISHED' && <div className="tiny" style={{ color: 'var(--warn)', marginTop: 4 }}>Có thay đổi chưa xuất bản</div>}
                </td>
                <td>{MODE_LABEL[c.accessMode]}{c.accessMode === 'PAID' && <div className="tiny muted">{vnd(c.priceVnd)}</div>}</td>
                <td className="right num">{c.lessons}</td>
                <td className="right num">{c.enrollments}</td>
                <td className="small muted nowrap">{relTime(c.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
