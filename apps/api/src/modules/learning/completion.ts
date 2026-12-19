import type { Tx } from '../../common/prisma.service.js';
import type { OutboxService } from '../../common/outbox.service.js';
import { allLessons, type VContent } from '../catalog/version.js';

/**
 * Kiểm tra hoàn thành khóa theo phiên bản đang bán: mọi bài thường đã đánh dấu xong,
 * mọi bài kiểm tra đã đạt. Đủ điều kiện thì phát sự kiện để worker cấp chứng chỉ.
 */
export async function checkCompletion(tx: Tx, outbox: OutboxService, userId: string, courseId: string) {
  const c = await tx.course.findUnique({ where: { id: courseId } });
  if (!c?.publishedVersionId) return false;
  if (await tx.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } })) return true;
  const v = await tx.courseVersion.findUniqueOrThrow({ where: { id: c.publishedVersionId } });
  const lessons = allLessons(v.content as unknown as VContent);
  const done = new Set((await tx.lessonProgress.findMany({ where: { userId, lessonId: { in: lessons.map((l) => l.id) }, completedAt: { not: null } } })).map((p) => p.lessonId));
  if (!lessons.every((l) => done.has(l.id))) return false;
  await outbox.add(tx, { type: 'CourseCompleted', payload: { userId, courseId } });
  return true;
}
