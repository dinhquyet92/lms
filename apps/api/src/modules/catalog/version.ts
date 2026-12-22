import { BadRequestException } from '@nestjs/common';
import { newId } from '../../common/ids.js';
import { drawShortfall, type DrawRule } from '../assessment/grade.js';

export type QKind = 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE' | 'FILL_BLANK' | 'MATCHING' | 'ORDERING' | 'SHORT_ANSWER';
export interface VQuestion {
  id: string; kind: QKind; text: string; options: { id: string; text: string }[]; correct: string[]; explanation: string;
  data?: any; points?: number; tags?: string[]; difficulty?: number;
}
export interface VResource { id: string; title: string; filename: string; mime: string; sizeBytes: number }
/** Tài liệu thư viện số gắn vào bài: mã LibraryRef, ghi chú và bắt buộc đọc lúc xuất bản (thông tin mô tả đọc bản mới nhất). */
export interface VLibraryRef { id: string; note: string; required: boolean }
export interface VLesson {
  id: string; title: string; kind: 'VIDEO' | 'TEXT' | 'QUIZ' | 'ASSIGNMENT' | 'PACKAGE'; durationSec: number; isPreview: boolean; body: string;
  /** Không có ở phiên bản xuất bản trước khi có Markdown: coi là PLAIN. */
  bodyFormat?: 'PLAIN' | 'MARKDOWN';
  /** Điều kiện hoàn thành. Phiên bản cũ không có: video 90%, bài đọc 0 giây (xem completionRule). */
  minWatchPercent?: number; minReadSec?: number;
  resources?: VResource[];
  library?: VLibraryRef[];
  /** Bài phải hoàn thành trước; trọng số trong điểm tổng. */
  prerequisiteIds?: string[]; gradeWeight?: number;
  mediaKey: string | null;
  quiz: null | {
    passPercent: number; timeLimitSec: number; maxAttempts: number; questions: VQuestion[];
    shuffleQuestions?: boolean; shuffleOptions?: boolean; partialCredit?: boolean; drawRules?: DrawRule[];
  };
  assignment?: null | VAssignment;
  /** Bài gói nội dung (SCORM, cmi5): gói lúc xuất bản và cách tính điểm. */
  package?: null | VPackage;
}
export interface VPackage { id: string; standard: 'SCORM12' | 'SCORM2004' | 'CMI5'; title: string; launch: string; auId?: string | null; moveOn?: string | null; masteryScore?: number | null; graded: boolean; passPercent: number }
export interface VCriterion { id: string; title: string; description: string; maxPoints: number }
export interface VAssignment { maxFiles: number; maxSizeMb: number; allowedExt: string[]; allowText: boolean; rubric: VCriterion[]; passPercent: number; maxSubmissions: number }

/** Điều kiện hoàn thành bài, có mặc định cho phiên bản xuất bản trước khi có quy tắc. */
export function completionRule(l: VLesson) {
  return { minWatchPercent: l.kind === 'VIDEO' ? (l.minWatchPercent ?? 90) : 0, minReadSec: l.kind === 'TEXT' ? (l.minReadSec ?? 0) : 0 };
}
export interface VSection { id: string; title: string; lessons: VLesson[]; unlockAt?: string | null; unlockAfterDays?: number | null }
export interface VContent {
  sections: VSection[];
  /** Ngân hàng câu hỏi của khóa lúc xuất bản (để rút đề ngẫu nhiên). */
  bank?: VQuestion[];
  settings?: { sequential?: boolean; minGradePercent?: number | null };
}

/** Bài có điểm (vào sổ điểm và điểm tổng). */
export const isGraded = (l: VLesson) => l.kind === 'QUIZ' || l.kind === 'ASSIGNMENT' || (l.kind === 'PACKAGE' && !!l.package?.graded);

export const allLessons = (c: VContent) => c.sections.flatMap((s) => s.lessons);

/** Bỏ đáp án, giải thích và nội dung trước khi trả ra ngoài. */
export function publicOutline(c: VContent) {
  return c.sections.map((s) => ({
    id: s.id, title: s.title,
    lessons: s.lessons.map((l) => ({
      id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, isPreview: l.isPreview,
      questionCount: l.quiz ? l.quiz.questions.length + (l.quiz.drawRules ?? []).reduce((a, r) => a + r.count, 0) : 0, resourceCount: l.resources?.length ?? 0, libraryCount: l.library?.length ?? 0,
    })),
  }));
}

/**
 * Xuất bản: chụp bản nháp thành phiên bản bất biến. Mã bài giữ nguyên giữa các phiên bản,
 * nên tiến độ người đang học không mất khi giảng viên sửa và xuất bản lại.
 */
export async function publishCourse(tx: any, courseId: string, actorId: string | null) {
  const c = await tx.course.findUniqueOrThrow({
    where: { id: courseId },
    include: { sections: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { lessons: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { assignment: true, resources: { where: { deletedAt: null }, orderBy: { position: 'asc' } }, libraryRefs: { where: { deletedAt: null }, orderBy: { position: 'asc' } }, quiz: { include: { questions: { where: { deletedAt: null }, orderBy: { position: 'asc' } } } } } } } },
      questionBank: { where: { deletedAt: null, quizId: null }, orderBy: { position: 'asc' } },
    },
  });
  const vq = (q: any): VQuestion => ({
    id: q.id, kind: q.kind, text: q.text, options: q.options, correct: q.correct, explanation: q.explanation, data: q.data ?? {},
    points: q.points, tags: q.tags, difficulty: q.difficulty,
  });
  const bank: VQuestion[] = c.questionBank.map(vq);
  const problems: string[] = [];
  const warnings: string[] = [];
  // Phụ đề gắn với video (không chụp vào phiên bản): chỉ nhắc, không chặn xuất bản
  const keys = c.sections.flatMap((s: any) => s.lessons).filter((l: any) => l.kind === 'VIDEO' && l.mediaKey).map((l: any) => l.mediaKey);
  const withCaptions = new Set((await tx.mediaAsset.findMany({ where: { hlsKey: { in: keys }, captions: { some: {} } }, select: { hlsKey: true } })).map((a: any) => a.hlsKey));
  const pkgIds = c.sections.flatMap((s: any) => s.lessons).map((l: any) => l.packageId).filter(Boolean);
  const pkgs = new Map((await tx.contentPackage.findMany({ where: { id: { in: pkgIds } } })).map((p: any) => [p.id, p]));
  const liveIds = new Set(c.sections.flatMap((s: any) => s.lessons.map((l: any) => l.id)));
  const content: VContent = {
    settings: { sequential: c.sequential, minGradePercent: c.minGradePercent },
    bank,
    sections: c.sections.map((s: any) => ({
      id: s.id, title: s.title, unlockAt: s.unlockAt ? s.unlockAt.toISOString() : null, unlockAfterDays: s.unlockAfterDays,
      lessons: s.lessons.map((l: any) => {
        if (l.kind === 'VIDEO' && !l.mediaKey) problems.push(`Bài "${l.title}" chưa có video đã chuyển mã xong`);
        const rules: DrawRule[] = l.quiz?.drawRules ?? [];
        if (l.kind === 'QUIZ' && !l.quiz?.questions.length && !rules.length) problems.push(`Bài kiểm tra "${l.title}" chưa có câu hỏi`);
        if (l.kind === 'QUIZ') for (const m of drawShortfall(bank, rules)) problems.push(`Bài kiểm tra "${l.title}": ${m}`);
        if (l.kind === 'PACKAGE' && !pkgs.get(l.packageId)) problems.push(`Bài "${l.title}" chưa tải gói SCORM hoặc cmi5`);
        const pk: any = l.kind === 'PACKAGE' ? pkgs.get(l.packageId) : null;
        if (l.kind === 'ASSIGNMENT' && !(l.assignment?.rubric as any[])?.length) problems.push(`Bài tập "${l.title}" chưa có tiêu chí chấm`);
        if (l.kind === 'VIDEO' && l.mediaKey && !withCaptions.has(l.mediaKey)) warnings.push(`Video "${l.title}" chưa có phụ đề`);
        return {
          id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, isPreview: l.isPreview, body: l.body, bodyFormat: l.bodyFormat,
          minWatchPercent: l.minWatchPercent, minReadSec: l.minReadSec,
          prerequisiteIds: (l.prerequisiteIds ?? []).filter((x: string) => liveIds.has(x)), gradeWeight: l.gradeWeight,
          assignment: l.assignment ? {
            maxFiles: l.assignment.maxFiles, maxSizeMb: l.assignment.maxSizeMb, allowedExt: l.assignment.allowedExt, allowText: l.assignment.allowText,
            rubric: l.assignment.rubric, passPercent: l.assignment.passPercent, maxSubmissions: l.assignment.maxSubmissions,
          } : null,
          resources: (l.resources ?? []).map((r: any) => ({ id: r.id, title: r.title, filename: r.filename, mime: r.mime, sizeBytes: Number(r.sizeBytes) })),
          library: (l.libraryRefs ?? []).map((r: any) => ({ id: r.id, note: r.note, required: r.required })),
          mediaKey: l.mediaKey,
          package: pk ? { id: pk.id, standard: pk.standard, title: pk.title, launch: pk.launch, auId: pk.auId, moveOn: pk.moveOn, masteryScore: pk.masteryScore, graded: l.packageGraded, passPercent: l.packagePassPercent } : null,
          quiz: l.quiz ? {
            passPercent: l.quiz.passPercent, timeLimitSec: l.quiz.timeLimitSec, maxAttempts: l.quiz.maxAttempts,
            shuffleQuestions: l.quiz.shuffleQuestions, shuffleOptions: l.quiz.shuffleOptions, partialCredit: l.quiz.partialCredit, drawRules: rules,
            questions: l.quiz.questions.map(vq),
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
