import { BadRequestException } from '@nestjs/common';
import { newId } from '../../common/ids.js';

export interface VQuestion { id: string; kind: 'SINGLE' | 'MULTIPLE'; text: string; options: { id: string; text: string }[]; correct: string[]; explanation: string }
export interface VResource { id: string; title: string; filename: string; mime: string; sizeBytes: number }
export interface VLesson {
  id: string; title: string; kind: 'VIDEO' | 'TEXT' | 'QUIZ'; durationSec: number; isPreview: boolean; body: string;
  /** Không có ở phiên bản xuất bản trước khi có Markdown: coi là PLAIN. */
  bodyFormat?: 'PLAIN' | 'MARKDOWN';
  /** Điều kiện hoàn thành. Phiên bản cũ không có: video 90%, bài đọc 0 giây (xem completionRule). */
  minWatchPercent?: number; minReadSec?: number;
  resources?: VResource[];
  mediaKey: string | null; quiz: null | { passPercent: number; timeLimitSec: number; maxAttempts: number; questions: VQuestion[] };
}

/** Điều kiện hoàn thành bài, có mặc định cho phiên bản xuất bản trước khi có quy tắc. */
export function completionRule(l: VLesson) {
  return { minWatchPercent: l.kind === 'VIDEO' ? (l.minWatchPercent ?? 90) : 0, minReadSec: l.kind === 'TEXT' ? (l.minReadSec ?? 0) : 0 };
}
export interface VSection { id: string; title: string; lessons: VLesson[] }
export interface VContent { sections: VSection[] }

export const allLessons = (c: VContent) => c.sections.flatMap((s) => s.lessons);

/** Bỏ đáp án, giải thích và nội dung trước khi trả ra ngoài. */
export function publicOutline(c: VContent) {
  return c.sections.map((s) => ({
    id: s.id, title: s.title,
    lessons: s.lessons.map((l) => ({ id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, isPreview: l.isPreview, questionCount: l.quiz?.questions.length ?? 0, resourceCount: l.resources?.length ?? 0 })),
  }));
}

/**
 * Xuất bản: chụp bản nháp thành phiên bản bất biến. Mã bài giữ nguyên giữa các phiên bản,
 * nên tiến độ người đang học không mất khi giảng viên sửa và xuất bản lại.
 */
export async function publishCourse(tx: any, courseId: string, actorId: string | null) {
  const c = await tx.course.findUniqueOrThrow({
    where: { id: courseId },
    include: { sections: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { lessons: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { resources: { where: { deletedAt: null }, orderBy: { position: 'asc' } }, quiz: { include: { questions: { orderBy: { position: 'asc' } } } } } } } } },
  });
  const problems: string[] = [];
  const warnings: string[] = [];
  // Phụ đề gắn với video (không chụp vào phiên bản): chỉ nhắc, không chặn xuất bản
  const keys = c.sections.flatMap((s: any) => s.lessons).filter((l: any) => l.kind === 'VIDEO' && l.mediaKey).map((l: any) => l.mediaKey);
  const withCaptions = new Set((await tx.mediaAsset.findMany({ where: { hlsKey: { in: keys }, captions: { some: {} } }, select: { hlsKey: true } })).map((a: any) => a.hlsKey));
  const content: VContent = {
    sections: c.sections.map((s: any) => ({
      id: s.id, title: s.title,
      lessons: s.lessons.map((l: any) => {
        if (l.kind === 'VIDEO' && !l.mediaKey) problems.push(`Bài "${l.title}" chưa có video đã chuyển mã xong`);
        if (l.kind === 'QUIZ' && !l.quiz?.questions.length) problems.push(`Bài kiểm tra "${l.title}" chưa có câu hỏi`);
        if (l.kind === 'VIDEO' && l.mediaKey && !withCaptions.has(l.mediaKey)) warnings.push(`Video "${l.title}" chưa có phụ đề`);
        return {
          id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, isPreview: l.isPreview, body: l.body, bodyFormat: l.bodyFormat,
          minWatchPercent: l.minWatchPercent, minReadSec: l.minReadSec,
          resources: (l.resources ?? []).map((r: any) => ({ id: r.id, title: r.title, filename: r.filename, mime: r.mime, sizeBytes: Number(r.sizeBytes) })),
          mediaKey: l.mediaKey,
          quiz: l.quiz ? {
            passPercent: l.quiz.passPercent, timeLimitSec: l.quiz.timeLimitSec, maxAttempts: l.quiz.maxAttempts,
            questions: l.quiz.questions.map((q: any) => ({ id: q.id, kind: q.kind, text: q.text, options: q.options, correct: q.correct, explanation: q.explanation })),
          } : null,
        };
      }),
    })),
  };
  const lessons = allLessons(content);
  if (!lessons.length) problems.push('Khóa học chưa có bài nào');
  if (problems.length) throw new BadRequestException(problems.join('. '));
  const last = await tx.courseVersion.findFirst({ where: { courseId }, orderBy: { number: 'desc' } });
  const v = await tx.courseVersion.create({
    data: {
      id: newId(), courseId, number: (last?.number ?? 0) + 1, title: c.title, content: content as any,
      lessonCount: lessons.length, totalSec: lessons.reduce((a, l) => a + l.durationSec, 0), publishedBy: actorId,
    },
  });
  await tx.course.update({ where: { id: courseId }, data: { publishedVersionId: v.id, status: 'PUBLISHED', hasDraftChanges: false } });
  return Object.assign(v, { warnings });
}
