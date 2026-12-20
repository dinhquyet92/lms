import { getMe, serverApi, SITE_URL } from '@/lib/server';
import { Editor } from './Editor';

export const metadata = { title: 'Soạn khóa học' };

export default async function CoursePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; lesson?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const [course, media, me] = await Promise.all([serverApi(`/admin/courses/${id}`), serverApi('/admin/media'), getMe()]);
  // Chỉ quản trị đổi được giảng viên phụ trách: lấy danh sách giảng viên để chọn
  const staff: any[] = me?.role === 'ADMIN' ? (await serverApi<any[]>('/admin/users')).filter((u) => u.role === 'INSTRUCTOR' || u.role === 'ADMIN') : [];
  return <Editor course={course} media={media} siteUrl={SITE_URL} tab={sp.tab ?? 'content'} lessonId={sp.lesson ?? null} staff={me?.role === 'ADMIN' ? staff : null} />;
}
