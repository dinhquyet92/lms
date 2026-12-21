import { allLessons, isGraded, type VContent } from '../catalog/version.js';
import { recordEvent } from '../../common/learning-record.js';
import { checkCompletion } from '../learning/completion.js';
import type { OutboxService } from '../../common/outbox.service.js';

/** Điểm cao nhất của mỗi bài có điểm (bài kiểm tra: lượt tốt nhất; bài tập: lần nộp được chấm cao nhất). */
export async function bestScores(db: any, userIds: string[], lessonIds: string[]) {
  const out = new Map<string, Map<string, number>>(); // userId -> lessonId -> %
  if (!userIds.length || !lessonIds.length) return out;
  const put = (u: string, l: string, v: number | null) => {
    if (v === null || v === undefined) return;
    const m = out.get(u) ?? new Map();
    m.set(l, Math.max(m.get(l) ?? 0, v));
    out.set(u, m);
  };
  const [att, sub, pkg] = await Promise.all([
    db.attempt.groupBy({ by: ['userId', 'lessonId'], where: { userId: { in: userIds }, lessonId: { in: lessonIds }, scorePercent: { not: null } }, _max: { scorePercent: true } }),
    db.submission.groupBy({ by: ['userId', 'lessonId'], where: { userId: { in: userIds }, lessonId: { in: lessonIds }, scorePercent: { not: null } }, _max: { scorePercent: true } }),
    db.packageAttempt.groupBy({ by: ['userId', 'lessonId'], where: { userId: { in: userIds }, lessonId: { in: lessonIds }, scorePercent: { not: null } }, _max: { scorePercent: true } }),
  ]);
  for (const r of [...att, ...sub, ...pkg]) put(r.userId, r.lessonId, r._max.scorePercent);
  return out;
}

/** Điểm tổng = trung bình có trọng số điểm cao nhất của các bài có điểm (bài chưa làm tính 0). */
export function weightedGrade(content: VContent, scores: Map<string, number> | undefined) {
  const items = allLessons(content).filter(isGraded).map((l) => ({ lessonId: l.id, title: l.title, kind: l.kind, weight: l.gradeWeight ?? 1, best: scores?.get(l.id) ?? null }));
  const w = items.reduce((a, i) => a + i.weight, 0);
  const percent = w ? Math.round(items.reduce((a, i) => a + i.weight * (i.best ?? 0), 0) / w) : null;
  return { items, percent };
}

/**
 * Ghi kết quả một bài có điểm: đạt thì đánh dấu bài hoàn thành; ghi nhật ký đạt hoặc chưa đạt; kiểm tra cấp chứng chỉ.
 * Dùng chung cho chấm tự động, chấm tay, chấm bài tập và phúc khảo.
 */
export async function applyResult(tx: any, outbox: OutboxService, r: {
  userId: string; courseId: string; lessonId: string; versionId: string | null; title: string; scorePercent: number; passed: boolean; extensions?: Record<string, any>; duration?: string;
}) {
  if (r.passed) {
    await tx.lessonProgress.upsert({
      where: { userId_lessonId: { userId: r.userId, lessonId: r.lessonId } }, update: { completedAt: new Date() },
      create: { userId: r.userId, lessonId: r.lessonId, completedAt: new Date() },
    });
  }
  await recordEvent(tx, {
    userId: r.userId, verb: r.passed ? 'passed' : 'failed', objectType: 'lesson', objectId: r.lessonId, objectName: r.title, courseId: r.courseId, versionId: r.versionId,
    result: { score: { scaled: r.scorePercent / 100, raw: r.scorePercent, min: 0, max: 100 }, success: r.passed, completion: r.passed, ...(r.duration ? { duration: r.duration } : {}), ...(r.extensions ? { extensions: r.extensions } : {}) },
  });
  return checkCompletion(tx, outbox, r.userId, r.courseId);
}
