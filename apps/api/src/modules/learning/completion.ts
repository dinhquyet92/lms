import type { Tx } from '../../common/prisma.service.js';
import type { OutboxService } from '../../common/outbox.service.js';
import { allLessons, type VContent } from '../catalog/version.js';
import { recordEvent } from '../../common/learning-record.js';

/**
 * Kiểm tra hoàn thành khóa theo phiên bản đang bán: mọi bài thường đã đánh dấu xong,
 * mọi bài kiểm tra đã đạt. Đủ điều kiện thì phát sự kiện để worker cấp chứng chỉ.
 */
export async function checkCompletion(tx: Tx, outbox: OutboxService, userId: string, courseId: string) {
  const c = await tx.course.findUnique({ where: { id: courseId } });
  if (!c?.publishedVersionId) return false;
  if (await tx.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } })) return true;
  const v = await tx.courseVersion.findUniqueOrThrow({ where: { id: c.publishedVersionId } });
  const content = v.content as unknown as VContent;
  const lessons = allLessons(content);
  const done = new Set((await tx.lessonProgress.findMany({ where: { userId, lessonId: { in: lessons.map((l) => l.id) }, completedAt: { not: null } } })).map((p) => p.lessonId));
  if (!lessons.every((l) => done.has(l.id))) return false;
  // Điểm tổng tối thiểu (nếu khóa đặt): trung bình có trọng số các bài có điểm
  const min = content.settings?.minGradePercent;
  if (min !== null && min !== undefined) {
    const { weightedGrade, bestScores } = await import('../assessment/gradebook.js');
    const g = weightedGrade(content, (await bestScores(tx, [userId], lessons.map((l) => l.id))).get(userId));
    if ((g.percent ?? 0) < min) return false;
  }
  // Chỉ ghi một lần cho mỗi lượt hoàn thành: sự kiện được phát lại khi chứng chỉ chưa tạo xong thì bỏ qua
  if (!(await tx.learningEvent.findFirst({ where: { userId, objectId: courseId, verb: 'completed' }, select: { id: true } }))) {
    await recordEvent(tx, { userId, verb: 'completed', objectType: 'course', objectId: courseId, objectName: c.title, courseId, versionId: v.id, result: { completion: true } });
  }
  await outbox.add(tx, { type: 'CourseCompleted', payload: { userId, courseId } });
  return true;
}
