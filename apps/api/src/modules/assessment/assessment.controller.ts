import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { OutboxService } from '../../common/outbox.service.js';
import { PrismaService } from '../../common/prisma.service.js';
import { courseForEdit, ownedCourses } from '../../common/ownership.js';
import { storage } from '../../adapters/storage.js';
import { allLessons, isGraded, type VContent } from '../catalog/version.js';
import { gradeAttempt, normalizeQuestion } from './grade.js';
import { applyResult, bestScores, weightedGrade } from './gradebook.js';
import { exportExcel, exportQti, importExcel, importQti } from './bankio.js';
import { sendDownload } from '../learning/learning.controller.js';
import { withImportSlot } from '../../common/zip-limits.js';

class GradeAttemptDto {
  /** Điểm giảng viên cho các câu tự luận: { [questionId]: điểm } */
  @IsObject() scores: Record<string, number>;
  @IsOptional() @IsString() @MaxLength(4000) feedback?: string;
}
class GradeSubmissionDto {
  /** Điểm theo từng tiêu chí: { [criterionId]: điểm } */
  @IsObject() rubricScores: Record<string, number>;
  @IsOptional() @IsString() @MaxLength(4000) feedback?: string;
}
class ResolveAppealDto {
  @IsIn(['ACCEPTED', 'REJECTED']) decision: 'ACCEPTED' | 'REJECTED';
  @IsString() @MinLength(2) @MaxLength(4000) response: string;
  /** Khi chấp nhận: điểm mới theo câu (lượt làm) hoặc theo tiêu chí (bài tập) */
  @IsOptional() @IsObject() scores?: Record<string, number>;
}
class CriterionDto {
  @IsString() @MaxLength(40) id: string;
  @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsInt() @Min(1) @Max(100) maxPoints: number;
}
class AssignmentDto {
  @IsInt() @Min(0) @Max(10) maxFiles: number;
  @IsInt() @Min(1) @Max(100) maxSizeMb: number;
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) allowedExt: string[];
  @IsBoolean() allowText: boolean;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => CriterionDto) rubric: CriterionDto[];
  @IsInt() @Min(0) @Max(100) passPercent: number;
  @IsInt() @Min(1) @Max(20) maxSubmissions: number;
}

/** Định dạng tệp bài tập được phép chọn (không cho tệp chạy được hay trang web). */
const SAFE_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv', 'md', 'zip', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'mp3', 'mp4', 'sql', 'py', 'js', 'ts', 'java', 'c', 'cpp'];

/**
 * Đánh giá ở back-office: ngân hàng câu hỏi (nhập, xuất QTI và Excel, thống kê từng câu), bài tập,
 * hàng chờ chấm (tự luận, bài tập), phúc khảo, sổ điểm. Giảng viên chỉ thao tác trên khóa mình phụ trách.
 */
@Roles('INSTRUCTOR')
@Controller('admin')
export class AssessmentController {
  constructor(private prisma: PrismaService, private audit: AuditService, private outbox: OutboxService) {}

  private touch(courseId: string) {
    return this.prisma.course.update({ where: { id: courseId }, data: { hasDraftChanges: true } });
  }
  private async version(versionId: string) {
    return (await this.prisma.courseVersion.findUniqueOrThrow({ where: { id: versionId } })).content as unknown as VContent;
  }

  // ─── Ngân hàng câu hỏi ───

  private bankView(q: any) {
    return { id: q.id, kind: q.kind, text: q.text, options: q.options, correct: q.correct, data: q.data, explanation: q.explanation, points: q.points, tags: q.tags, difficulty: q.difficulty, updatedAt: q.updatedAt };
  }

  @Get('courses/:id/bank')
  async bank(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const qs = await this.prisma.question.findMany({ where: { courseId: id, quizId: null, deletedAt: null }, orderBy: { position: 'asc' } });
    const tags = [...new Set(qs.flatMap((q) => q.tags))].sort();
    return { questions: qs.map((q) => this.bankView(q)), tags };
  }

  @Post('courses/:id/bank')
  async addBank(@Param('id') id: string, @Body() body: any, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const r = normalizeQuestion(body);
    if ('error' in r) throw new BadRequestException(r.error);
    const last = await this.prisma.question.findFirst({ where: { courseId: id, quizId: null }, orderBy: { position: 'desc' } });
    const q = await this.prisma.question.create({ data: { id: newId(), courseId: id, ...this.qData(r.q), position: (last?.position ?? -1) + 1 } });
    await this.touch(id);
    return this.bankView(q);
  }

  private qData(q: any) {
    return { kind: q.kind, text: q.text, options: q.options, correct: q.correct, data: q.data ?? {}, explanation: q.explanation ?? '', points: q.points ?? 1, tags: q.tags ?? [], difficulty: q.difficulty ?? 2 };
  }

  private async bankQuestion(qid: string, u: AuthUser) {
    const q = await this.prisma.question.findUnique({ where: { id: qid } });
    if (!q || q.deletedAt || !q.courseId || q.quizId) throw new NotFoundException('Không tìm thấy câu hỏi');
    await courseForEdit(this.prisma, u, q.courseId);
    return q;
  }

  @Put('bank/:qid')
  async updateBank(@Param('qid') qid: string, @Body() body: any, @CurrentUser() u: AuthUser) {
    const old = await this.bankQuestion(qid, u);
    const r = normalizeQuestion(body);
    if ('error' in r) throw new BadRequestException(r.error);
    const q = await this.prisma.question.update({ where: { id: qid }, data: this.qData(r.q) });
    await this.touch(old.courseId!);
    return this.bankView(q);
  }

  /** Xóa mềm: phiên bản đang học vẫn rút được câu này cho đến khi xuất bản lại. */
  @Delete('bank/:qid')
  async deleteBank(@Param('qid') qid: string, @CurrentUser() u: AuthUser) {
    const q = await this.bankQuestion(qid, u);
    await this.prisma.question.update({ where: { id: qid }, data: { deletedAt: new Date() } });
    await this.touch(q.courseId!);
    return { ok: true };
  }

  @Get('courses/:id/bank/export')
  async exportBank(@Param('id') id: string, @Query('format') format: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const c = await courseForEdit(this.prisma, u, id);
    const qs = (await this.prisma.question.findMany({ where: { courseId: id, quizId: null, deletedAt: null }, orderBy: { position: 'asc' } })) as any[];
    if (format === 'xlsx') { sendDownload(res, `ngan-hang-cau-hoi-${c.slug}.xlsx`); res.send(await exportExcel(qs)); return; }
    sendDownload(res, `qti3-${c.slug}.zip`);
    res.send(await exportQti(qs, c.title));
  }


  @Get('bank-template.xlsx')
  async template(@Res() res: Response) {
    sendDownload(res, 'mau-nhap-cau-hoi.xlsx');
    res.send(await exportExcel([], true));
  }

  /** Nhập câu hỏi vào ngân hàng từ gói QTI (2.1 hoặc 3.0, .zip hoặc .xml) hoặc tệp Excel theo mẫu. */
  @Post('courses/:id/bank/import')
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: 50 * 1024 * 1024 } }))
  async importBank(@Param('id') id: string, @UploadedFile() file: { path: string; originalname: string } | undefined, @Body('tag') tag: string | undefined, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn tệp');
    try {
      await courseForEdit(this.prisma, u, id);
      const buf = await readFile(file.path);
      let r;
      try {
        if (/\.xlsx$/i.test(file.originalname)) r = await withImportSlot(() => importExcel(buf));
        else if (/\.(zip|xml)$/i.test(file.originalname)) r = await withImportSlot(() => importQti(buf, file.originalname));
        else throw new Error('Chỉ nhận gói QTI (.zip, .xml) hoặc tệp Excel (.xlsx)');
      } catch (e: any) { throw new BadRequestException(e.message); }
      const extra = tag?.trim() ? [tag.trim().slice(0, 40)] : [];
      const last = await this.prisma.question.findFirst({ where: { courseId: id, quizId: null }, orderBy: { position: 'desc' } });
      let pos = (last?.position ?? -1) + 1;
      await this.prisma.$transaction(r.questions.map((q) => this.prisma.question.create({ data: { id: newId(), courseId: id, ...this.qData({ ...q, tags: [...new Set([...(q.tags ?? []), ...extra])] }), position: pos++ } })));
      if (r.questions.length) await this.touch(id);
      await this.audit.log(u, 'bank.import', 'Course', id, { file: file.originalname, created: r.questions.length, skipped: r.skipped.length });
      return { created: r.questions.length, skipped: r.skipped };
    } finally {
      await rm(file.path, { force: true });
    }
  }

  /** Thống kê từng câu qua các lượt đã chấm: số lượt gặp, tỉ lệ đúng hoàn toàn, điểm trung bình. */
  @Get('courses/:id/question-stats')
  async stats(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const atts = await this.prisma.attempt.findMany({ where: { courseId: id, submittedAt: { not: null } }, select: { itemScores: true, questions: true } });
    const m = new Map<string, { text: string; seen: number; full: number; earned: number; max: number }>();
    for (const a of atts) {
      const items: any[] = (a.questions as any)?.items ?? [];
      const sc = (a.itemScores ?? {}) as Record<string, any>;
      for (const q of items) {
        const s = sc[q.id];
        if (!s || s.pending) continue;
        const cur = m.get(q.id) ?? { text: q.text, seen: 0, full: 0, earned: 0, max: 0 };
        cur.seen++; cur.earned += s.earned; cur.max += s.max; if (s.earned >= s.max) cur.full++;
        m.set(q.id, cur);
      }
    }
    return [...m.entries()].map(([qid, v]) => ({ questionId: qid, text: v.text, seen: v.seen, correctRate: Math.round((v.full / v.seen) * 100), avgPercent: v.max ? Math.round((v.earned / v.max) * 100) : 0 }))
      .sort((a, b) => a.correctRate - b.correctRate);
  }

  // ─── Bài tập ───

  @Put('lessons/:id/assignment')
  async saveAssignment(@Param('id') id: string, @Body() dto: AssignmentDto, @CurrentUser() u: AuthUser) {
    const l = await this.prisma.lesson.findUnique({ where: { id }, include: { section: true } });
    if (!l || l.deletedAt) throw new NotFoundException('Không tìm thấy bài học');
    await courseForEdit(this.prisma, u, l.section.courseId);
    if (l.kind !== 'ASSIGNMENT') throw new BadRequestException('Bài này không phải bài tập');
    const ext = [...new Set(dto.allowedExt.map((e) => e.toLowerCase().replace(/^\./, '')))];
    const bad = ext.filter((e) => !SAFE_EXT.includes(e));
    if (bad.length) throw new BadRequestException(`Không nhận định dạng: ${bad.join(', ')}`);
    if (!dto.allowText && (!dto.maxFiles || !ext.length)) throw new BadRequestException('Cần cho nộp tệp hoặc bài viết');
    if (!dto.rubric.length) throw new BadRequestException('Cần ít nhất một tiêu chí chấm');
    if (new Set(dto.rubric.map((r) => r.id)).size !== dto.rubric.length) throw new BadRequestException('Mã tiêu chí bị trùng');
    const data = { ...dto, allowedExt: ext, rubric: dto.rubric.map((r) => ({ ...r, description: r.description ?? '' })) as any };
    await this.prisma.assignment.upsert({ where: { lessonId: id }, update: data, create: { lessonId: id, ...data } });
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  // ─── Hàng chờ chấm ───

  /** Việc cần chấm trong các khóa mình phụ trách: lượt làm có câu tự luận, bài tập đã nộp, yêu cầu phúc khảo. */
  @Get('reviews')
  async reviews(@CurrentUser() u: AuthUser) {
    const courses = await this.prisma.course.findMany({ where: ownedCourses(u), select: { id: true, title: true, slug: true, publishedVersionId: true } });
    const ids = courses.map((c) => c.id);
    const [atts, subs, appeals] = await Promise.all([
      this.prisma.attempt.findMany({ where: { courseId: { in: ids }, needsReview: true }, orderBy: { submittedAt: 'asc' }, take: 200 }),
      this.prisma.submission.findMany({ where: { courseId: { in: ids }, status: 'SUBMITTED' }, orderBy: { submittedAt: 'asc' }, take: 200 }),
      this.prisma.gradeAppeal.findMany({ where: { courseId: { in: ids }, status: 'OPEN' }, orderBy: { createdAt: 'asc' }, take: 200 }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set([...atts, ...subs, ...appeals].map((x) => x.userId))] } }, select: { id: true, fullName: true, email: true } });
    const titles = new Map<string, string>();
    for (const c of courses) if (c.publishedVersionId) for (const l of allLessons(await this.version(c.publishedVersionId))) titles.set(l.id, l.title);
    const who = (id: string) => users.find((x) => x.id === id) ?? null;
    const course = (id: string) => courses.find((c) => c.id === id)?.title ?? '';
    return {
      attempts: atts.map((a) => ({ id: a.id, learner: who(a.userId), course: course(a.courseId), lesson: titles.get(a.lessonId) ?? 'Bài kiểm tra', submittedAt: a.submittedAt })),
      submissions: subs.map((s) => ({ id: s.id, learner: who(s.userId), course: course(s.courseId), lesson: titles.get(s.lessonId) ?? 'Bài tập', submittedAt: s.submittedAt, files: (s.files as any[]).length })),
      appeals: appeals.map((a) => ({ id: a.id, learner: who(a.userId), course: course(a.courseId), lesson: titles.get(a.lessonId) ?? '', itemType: a.itemType, itemId: a.itemId, reason: a.reason, oldScore: a.oldScore, createdAt: a.createdAt })),
    };
  }

  private async ownItemCourse(courseId: string, u: AuthUser) {
    const c = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!c) throw new NotFoundException();
    if (u.role !== 'ADMIN' && c.ownerId !== u.id) throw new ForbiddenException('Bài này thuộc khóa bạn không phụ trách');
    return c;
  }

  @Get('attempts/:id')
  async attempt(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const a = await this.prisma.attempt.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Không tìm thấy lượt làm bài');
    await this.ownItemCourse(a.courseId, u);
    const learner = await this.prisma.user.findUnique({ where: { id: a.userId }, select: { fullName: true, email: true } });
    const title = allLessons(await this.version(a.versionId)).find((l) => l.id === a.lessonId)?.title;
    return { id: a.id, lesson: title, learner, questions: (a.questions as any).items, passPercent: (a.questions as any).passPercent, answers: a.answers, itemScores: a.itemScores, scorePercent: a.scorePercent, passed: a.passed, needsReview: a.needsReview, feedback: a.feedback, submittedAt: a.submittedAt };
  }

  /** Chấm tay câu tự luận (hoặc chấm lại khi phúc khảo). Điểm các câu khác giữ theo máy chấm trừ khi có điểm mới. */
  private async regradeAttempt(tx: any, a: any, scores: Record<string, number>, feedback: string | undefined, u: AuthUser, extra: Record<string, any> = {}) {
    const snap = a.questions as any;
    const manual: Record<string, number> = {};
    for (const q of snap.items) {
      if (scores[q.id] === undefined) continue;
      const v = Number(scores[q.id]), max = q.points ?? 1;
      if (!Number.isFinite(v) || v < 0 || v > max) throw new BadRequestException(`Điểm câu "${String(q.text).slice(0, 40)}" phải từ 0 đến ${max}`);
      manual[q.id] = v;
    }
    const g = gradeAttempt(snap.items, a.answers as any, snap.passPercent, !!snap.partialCredit, manual);
    for (const [qid, v] of Object.entries(manual)) if (g.itemScores[qid] && !g.itemScores[qid].pending) g.itemScores[qid] = { earned: Math.min(g.itemScores[qid].max, Math.max(0, v)), max: g.itemScores[qid].max };
    // Phúc khảo bài đã chấm tay: giữ điểm tự luận cũ cho câu không chấm lại
    const prev = (a.itemScores ?? {}) as Record<string, any>;
    for (const [qid, s] of Object.entries(g.itemScores)) if (s.pending && prev[qid] && !prev[qid].pending) g.itemScores[qid] = { earned: prev[qid].earned, max: prev[qid].max };
    if (Object.values(g.itemScores).some((s) => s.pending)) throw new BadRequestException('Còn câu tự luận chưa có điểm');
    const earned = Object.values(g.itemScores).reduce((x, s) => x + s.earned, 0), max = Object.values(g.itemScores).reduce((x, s) => x + s.max, 0);
    const scorePercent = max ? Math.round((earned / max) * 100) : 0;
    const passed = scorePercent >= snap.passPercent;
    await tx.attempt.update({ where: { id: a.id }, data: { itemScores: g.itemScores as any, scorePercent, passed, needsReview: false, feedback: feedback ?? a.feedback, gradedById: u.id, gradedAt: new Date() } });
    const title = allLessons(await this.version(a.versionId)).find((l) => l.id === a.lessonId)?.title ?? 'Bài kiểm tra';
    await applyResult(tx, this.outbox, { userId: a.userId, courseId: a.courseId, lessonId: a.lessonId, versionId: a.versionId, title, scorePercent, passed, extensions: { attemptId: a.id, gradedBy: 'instructor', ...extra } });
    return { scorePercent, passed };
  }

  @Post('attempts/:id/grade')
  async gradeAttempt(@Param('id') id: string, @Body() dto: GradeAttemptDto, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${id}::uuid FOR UPDATE`;
      const a = await tx.attempt.findUnique({ where: { id } });
      if (!a || !a.submittedAt) throw new NotFoundException('Không tìm thấy lượt làm đã nộp');
      await this.ownItemCourse(a.courseId, u);
      if (!a.needsReview) throw new ConflictException('Lượt này đã chấm xong; muốn sửa điểm hãy dùng phúc khảo');
      return this.regradeAttempt(tx, a, dto.scores, dto.feedback, u);
    });
    await this.audit.log(u, 'attempt.grade', 'Attempt', id, r);
    return r;
  }

  @Get('submissions/:id')
  async submission(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const s = await this.prisma.submission.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Không tìm thấy bài nộp');
    await this.ownItemCourse(s.courseId, u);
    const l = allLessons(await this.version(s.versionId)).find((x) => x.id === s.lessonId);
    const learner = await this.prisma.user.findUnique({ where: { id: s.userId }, select: { fullName: true, email: true } });
    return {
      id: s.id, lesson: l?.title, instructions: l?.body ?? '', rubric: l?.assignment?.rubric ?? [], passPercent: l?.assignment?.passPercent ?? 50, learner,
      text: s.text, files: (s.files as any[]).map((f, i) => ({ index: i, filename: f.filename, sizeBytes: f.sizeBytes, url: `/api/admin/submissions/${s.id}/files/${i}` })),
      status: s.status, rubricScores: s.rubricScores, scorePercent: s.scorePercent, passed: s.passed, feedback: s.feedback, submittedAt: s.submittedAt, gradedAt: s.gradedAt,
    };
  }

  @Get('submissions/:id/files/:index')
  async submissionFile(@Param('id') id: string, @Param('index') index: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const s = await this.prisma.submission.findUnique({ where: { id } });
    if (!s) throw new NotFoundException();
    await this.ownItemCourse(s.courseId, u);
    const f = (s.files as any[])[Number(index)];
    if (!f) throw new NotFoundException();
    sendDownload(res, f.filename);
    (await storage().get(f.key)).pipe(res);
  }

  private async scoreSubmission(tx: any, s: any, rubricScores: Record<string, number>, feedback: string | undefined, u: AuthUser, extra: Record<string, any> = {}) {
    const l = allLessons(await this.version(s.versionId)).find((x) => x.id === s.lessonId);
    const rubric = l?.assignment?.rubric ?? [];
    const scores: Record<string, number> = {};
    for (const c of rubric) {
      const v = Number(rubricScores[c.id]);
      if (!Number.isFinite(v) || v < 0 || v > c.maxPoints) throw new BadRequestException(`Tiêu chí "${c.title}": điểm từ 0 đến ${c.maxPoints}`);
      scores[c.id] = v;
    }
    const max = rubric.reduce((a, c) => a + c.maxPoints, 0);
    const scorePercent = max ? Math.round((Object.values(scores).reduce((a, v) => a + v, 0) / max) * 100) : 0;
    const passed = scorePercent >= (l?.assignment?.passPercent ?? 50);
    await tx.submission.update({ where: { id: s.id }, data: { rubricScores: scores, scorePercent, passed, feedback: feedback ?? s.feedback, status: 'GRADED', gradedById: u.id, gradedAt: new Date() } });
    await applyResult(tx, this.outbox, { userId: s.userId, courseId: s.courseId, lessonId: s.lessonId, versionId: s.versionId, title: l?.title ?? 'Bài tập', scorePercent, passed, extensions: { submissionId: s.id, ...extra } });
    return { scorePercent, passed };
  }

  @Post('submissions/:id/grade')
  async gradeSubmission(@Param('id') id: string, @Body() dto: GradeSubmissionDto, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Submission" WHERE id = ${id}::uuid FOR UPDATE`;
      const s = await tx.submission.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Không tìm thấy bài nộp');
      await this.ownItemCourse(s.courseId, u);
      if (s.status === 'GRADED') throw new ConflictException('Bài này đã chấm; muốn sửa điểm hãy dùng phúc khảo');
      return this.scoreSubmission(tx, s, dto.rubricScores, dto.feedback, u);
    });
    await this.audit.log(u, 'submission.grade', 'Submission', id, r);
    return r;
  }

  // ─── Phúc khảo ───

  @Get('appeals/:id')
  async appeal(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const ap = await this.prisma.gradeAppeal.findUnique({ where: { id } });
    if (!ap) throw new NotFoundException('Không tìm thấy yêu cầu phúc khảo');
    await this.ownItemCourse(ap.courseId, u);
    const item = ap.itemType === 'attempt' ? await this.attempt(ap.itemId, u) : await this.submission(ap.itemId, u);
    return { ...ap, item };
  }

  /** Giải quyết phúc khảo: từ chối (giữ điểm) hoặc chấp nhận và chấm lại. Điểm cũ, mới lưu ở yêu cầu và nhật ký thao tác. */
  @Post('appeals/:id/resolve')
  async resolve(@Param('id') id: string, @Body() dto: ResolveAppealDto, @CurrentUser() u: AuthUser) {
    const out = await this.prisma.$transaction(async (tx) => {
      const ap = await tx.gradeAppeal.findUnique({ where: { id } });
      if (!ap || ap.status !== 'OPEN') throw new NotFoundException('Không tìm thấy yêu cầu đang mở');
      await this.ownItemCourse(ap.courseId, u);
      let newScore: number | null = null;
      if (dto.decision === 'ACCEPTED') {
        if (!dto.scores) throw new BadRequestException('Chấp nhận phúc khảo cần điểm chấm lại');
        if (ap.itemType === 'attempt') {
          const a = await tx.attempt.findUniqueOrThrow({ where: { id: ap.itemId } });
          newScore = (await this.regradeAttempt(tx, a, dto.scores, undefined, u, { appealId: ap.id })).scorePercent;
        } else {
          const s = await tx.submission.findUniqueOrThrow({ where: { id: ap.itemId } });
          newScore = (await this.scoreSubmission(tx, s, dto.scores, undefined, u, { appealId: ap.id })).scorePercent;
        }
      }
      await tx.gradeAppeal.update({ where: { id }, data: { status: dto.decision, response: dto.response, newScore, resolvedById: u.id, resolvedAt: new Date() } });
      return { status: dto.decision, oldScore: ap.oldScore, newScore };
    });
    await this.audit.log(u, 'appeal.resolve', 'GradeAppeal', id, out);
    return out;
  }

  // ─── Sổ điểm ───

  @Get('courses/:id/gradebook')
  async gradebook(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const { items, rows, c } = await this.gradebookData(id, u);
    return { items, rows, minGradePercent: c.minGradePercent };
  }

  @Get('courses/:id/gradebook.xlsx')
  async gradebookXlsx(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const { items, rows, c } = await this.gradebookData(id, u);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sổ điểm');
    ws.addRow(['Học viên', 'Email', ...items.map((i) => `${i.title} (x${i.weight})${i.selfReported ? ' [gói tự báo]' : ''}`), 'Điểm tổng', 'Bài đã xong', 'Chứng chỉ']).font = { bold: true };
    for (const r of rows) ws.addRow([r.fullName, r.email, ...items.map((i) => r.scores[i.lessonId] ?? ''), r.grade ?? '', `${r.completed}/${r.total}`, r.certified ? 'Có' : '']);
    ws.columns.forEach((col, i) => { col.width = i < 2 ? 28 : 16; });
    await this.audit.log(u, 'report.export', 'Course', c.id, { file: `so-diem-${c.slug}.xlsx` });
    sendDownload(res, `so-diem-${c.slug}.xlsx`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  private async gradebookData(id: string, u: AuthUser) {
    const c = await courseForEdit(this.prisma, u, id);
    if (!c.publishedVersionId) return { items: [] as any[], rows: [] as any[], c };
    const content = await this.version(c.publishedVersionId);
    const lessons = allLessons(content);
    const ens = await this.prisma.enrollment.findMany({ where: { courseId: id, revokedAt: null }, include: { user: { select: { id: true, fullName: true, email: true, deletedAt: true } } } });
    const users = [...new Map(ens.filter((e) => !e.user.deletedAt).map((e) => [e.userId, e.user])).values()];
    const ids = users.map((x) => x.id);
    const [scores, prog, certs] = await Promise.all([
      bestScores(this.prisma, ids, lessons.map((l) => l.id)),
      this.prisma.lessonProgress.groupBy({ by: ['userId'], where: { userId: { in: ids }, lessonId: { in: lessons.map((l) => l.id) }, completedAt: { not: null } }, _count: { _all: true } }),
      this.prisma.certificate.findMany({ where: { courseId: id, userId: { in: ids } }, select: { userId: true } }),
    ]);
    // Điểm của gói SCORM, cmi5 do chính nội dung gói gửi lên từ trình duyệt người học: ghi rõ là tự báo, không dùng cho thi quan trọng
    const items = lessons.filter(isGraded).map((l) => ({ lessonId: l.id, title: l.title, kind: l.kind, weight: l.gradeWeight ?? 1, selfReported: l.kind === 'PACKAGE' }));
    const rows = users.map((x) => {
      const g = weightedGrade(content, scores.get(x.id));
      return {
        userId: x.id, fullName: x.fullName, email: x.email, scores: Object.fromEntries(g.items.map((i) => [i.lessonId, i.best])) as Record<string, number | null>, grade: g.percent,
        completed: (prog as any[]).find((p) => p.userId === x.id)?._count._all ?? 0, total: lessons.length, certified: certs.some((cc) => cc.userId === x.id),
      };
    }).sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
    return { items, rows, c };
  }
}
