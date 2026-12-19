import { serverApi, SITE_URL } from '@/lib/server';
import { Editor } from './Editor';

export const metadata = { title: 'Soạn khóa học' };

export default async function CoursePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; lesson?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const [course, media] = await Promise.all([serverApi(`/admin/courses/${id}`), serverApi('/admin/media')]);
  return <Editor course={course} media={media} siteUrl={SITE_URL} tab={sp.tab ?? 'content'} lessonId={sp.lesson ?? null} />;
}
