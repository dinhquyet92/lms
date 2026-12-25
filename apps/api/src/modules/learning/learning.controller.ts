import { contentOrigin } from '../packages/token.js';
import { launchUrl } from '../packages/packages.controller.js';
import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Res, UploadedFiles, UseInterceptors, GoneException,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser, Public, type AuthUser } from '../../common/auth.js';
import { newId } from '../../common/ids.js';
import { OutboxService } from '../../common/outbox.service.js';
import { PrismaService } from '../../common/prisma.service.js';
import { HB_USERS, hbKey, RedisService } from '../../common/redis.service.js';
import { storage } from '../../adapters/storage.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import { allLessons, type VContent, type VLesson } from '../catalog/version.js';
import { composeAttempt, gradeAttempt, stripAnswers, type Answers } from '../assessment/grade.js';
import { applyResult, bestScores, weightedGrade } from '../assessment/gradebook.js';
import { lockMap, type LockInfo } from './locks.js';
import { FilesInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname } from 'node:path';
import { checkCompletion } from './completion.js';
import { signMedia, verifyMedia } from './media-token.js';
import { openMediaKey } from '../../common/media-crypto.js';
import { recordEvent, toStatement } from '../../common/learning-record.js';
import { completionRule } from '../catalog/version.js';
import { renderBody, renderInline } from '../content/markdown.js';
import { parseCues, plainCueText } from '../content/captions.js';
import { LibraryService } from '../library/library.service.js';
import { fileLink, isUuid, itemLink, libraryConfig, publicUrls } from '../library/dspace.js';
import { fullMap, orMaps, recordWatch, watchedPercent } from './watch.js';

class HeartbeatDto {
  @IsInt() @Min(0) @Max(86_400) positionSec: number;
}
class CompleteDto {
  /** Vị trí cuối khi video phát hết: tính như một nhịp tiến độ cuối cùng. */
  @IsOptional() @IsInt() @Min(0) @Max(86_400) positionSec?: number;
}
class NoteDto {
  @IsString() @MinLength(1) @MaxLength(2000) body: string;
  @IsOptional() @IsInt() @Min(0) positionSec?: number;
}
class PostDto {
  @IsString() @MinLength(2) @MaxLength(4000) body: string;
  @IsOptional() @IsUUID() parentId?: string;
}
class AnswersDto {
  @IsOptional() @IsObject() answers?: Answers;
}
class SubmitWorkDto {
  @IsOptional() @IsString() @MaxLength(20_000) text?: string;
}
class AppealDto {
  @IsString() @MinLength(10) @MaxLength(2000) reason: string;
}

/** Bộ nhớ đệm nội dung phiên bản (bất biến nên đệm được), dùng cho các lượt tải đoạn video. */
const versionCache = new Map<string, { at: number; content: VContent }>();
/** HTML của bài đọc theo phiên bản (bất biến nên đệm được). */
const htmlCache = new Map<string, string>();

@Controller()
export class LearningController {
  constructor(private prisma: PrismaService, private enroll: EnrollmentService, private redis: RedisService, private outbox: OutboxService, private lib: LibraryService) {}

  private async version(versionId: string): Promise<VContent> {
    const hit = versionCache.get(versionId);
    if (hit && Date.now() - hit.at < 300_000) return hit.content;
    const v = await this.prisma.courseVersion.findUniqueOrThrow({ where: { id: versionId } });
    const content = v.content as unknown as VContent;
    versionCache.set(versionId, { at: Date.now(), content });
    return content;
  }

  /** Mọi truy cập nội dung đi qua đây: khóa đã xuất bản + người dùng có quyền học (chống IDOR). */
  private async courseWithAccess(slug: string, user: AuthUser) {
    const c = await this.prisma.course.findUnique({ where: { slug } });
    if (!c || !c.publishedVersionId) throw new NotFoundException('Không tìm thấy khóa học');
    if (!(await this.enroll.hasAccess(user.id, c.id))) throw new ForbiddenException('Bạn chưa có quyền học khóa này');
    return { course: c, content: await this.version(c.publishedVersionId) };
  }

  /**
   * Học thử: người đã đăng nhập nhưng chưa có quyền học vẫn mở được các bài giảng viên đánh dấu "Cho học thử"
   * trong phiên bản đang xuất bản. Không áp dụng cho khóa riêng của đơn vị (PRIVATE).
   * Học thử chỉ để xem: không ghi tiến độ, không làm bài kiểm tra, không ghi chú, không hỏi đáp, không chứng chỉ.
   */
  private async courseForLesson(slug: string, lessonId: string, user: AuthUser, opts: { allowLocked?: boolean } = {}) {
    const c = await this.prisma.course.findUnique({ where: { slug } });
    if (!c || !c.publishedVersionId) throw new NotFoundException('Không tìm thấy khóa học');
    const content = await this.version(c.publishedVersionId);
    const l = this.lessonOf(content, lessonId);
    if (await this.enroll.hasAccess(user.id, c.id)) {
      const lock = (await this.locks(user.id, c.id, content)).get(lessonId) ?? { locked: false };
      if (lock.locked && !opts.allowLocked) throw new ForbiddenException(lock.reason ?? 'Bài này chưa mở');
      return { course: c, content, lesson: l, preview: false, lock };
    }
    if (c.accessMode !== 'PRIVATE' && l.isPreview) return { course: c, content, lesson: l, preview: true, lock: { locked: false } as LockInfo };
    throw new ForbiddenException(c.accessMode === 'PRIVATE' ? 'Bạn chưa có quyền học khóa này' : 'Bài này chỉ dành cho người đã mua khóa học');
  }

  private lessonOf(content: VContent, lessonId: string): VLesson {
    const l = allLessons(content).find((x) => x.id === lessonId);
    if (!l) throw new NotFoundException('Không tìm thấy bài học');
    return l;
  }

  /** Khóa có đặt điều kiện mở bài không (tránh truy vấn thừa với khóa thường). */
  private hasLocks(content: VContent) {
    return !!content.settings?.sequential || content.sections.some((s) => s.unlockAt || s.unlockAfterDays) || allLessons(content).some((l) => l.prerequisiteIds?.length);
  }

  /** Trạng thái mở của mọi bài với một người học. */
  private async locks(userId: string, courseId: string, content: VContent): Promise<Map<string, LockInfo>> {
    if (!this.hasLocks(content)) return new Map();
    const ids = allLessons(content).map((l) => l.id);
    const [prog, en] = await Promise.all([
      this.prisma.lessonProgress.findMany({ where: { userId, lessonId: { in: ids }, completedAt: { not: null } }, select: { lessonId: true } }),
      this.prisma.enrollment.findFirst({ where: { userId, courseId, revokedAt: null }, orderBy: { startsAt: 'asc' }, select: { startsAt: true } }),
    ]);
    return lockMap(content, new Set(prog.map((p) => p.lessonId)), en?.startsAt ?? null);
  }

  /** Bài đang khóa thì từ chối (xem video, ghi tiến độ, làm bài, nộp bài, tải tài liệu). */
  private async assertOpen(userId: string, courseId: string, content: VContent, lessonId: string) {
    const st = (await this.locks(userId, courseId, content)).get(lessonId);
    if (st?.locked) throw new ForbiddenException(st.reason ?? 'Bài này chưa mở');
  }

  /** Bài trong khóa đã có quyền học, đang mở. */
  private async openLesson(slug: string, lessonId: string, user: AuthUser) {
    const r = await this.courseWithAccess(slug, user);
    const l = this.lessonOf(r.content, lessonId);
    await this.assertOpen(user.id, r.course.id, r.content, lessonId);
    return { ...r, lesson: l };
  }

  @Get('learn/:slug')
  async course(@Param('slug') slug: string, @CurrentUser() user: AuthUser) {
    const c0 = await this.prisma.course.findUnique({ where: { slug } });
    if (c0?.publishedVersionId && c0.accessMode !== 'PRIVATE' && !(await this.enroll.hasAccess(user.id, c0.id))) {
      // Chưa có quyền học: nếu khóa có bài học thử thì trả mục lục ở chế độ học thử, các bài khác bị khóa
      const content = await this.version(c0.publishedVersionId);
      const all = allLessons(content);
      if (!all.some((l) => l.isPreview)) throw new ForbiddenException('Bạn chưa có quyền học khóa này');
      return {
        id: c0.id, slug: c0.slug, title: c0.title, instructor: c0.instructor, coverColor: c0.coverColor,
        preview: true, accessMode: c0.accessMode,
        sections: content.sections.map((s) => ({
          id: s.id, title: s.title,
          lessons: s.lessons.map((l) => ({ id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, done: false, isPreview: l.isPreview, locked: !l.isPreview })),
        })),
        completed: 0, total: all.length, lastLessonId: null, certificate: null,
      };
    }
    const { course: c, content } = await this.courseWithAccess(slug, user);
    const ids = allLessons(content).map((l) => l.id);
    const prog = await this.prisma.lessonProgress.findMany({ where: { userId: user.id, lessonId: { in: ids } }, orderBy: { updatedAt: 'desc' } });
    const done = new Set(prog.filter((p) => p.completedAt).map((p) => p.lessonId));
    const cert0 = await this.prisma.certificate.findUnique({ where: { userId_courseId: { userId: user.id, courseId: c.id } } });
    const cert = cert0?.revokedAt ? null : cert0;
    const locks = await this.locks(user.id, c.id, content);
    return {
      id: c.id, slug: c.slug, title: c.title, instructor: c.instructor, coverColor: c.coverColor,
      sections: content.sections.map((s) => ({
        id: s.id, title: s.title,
        lessons: s.lessons.map((l) => {
          const lk = locks.get(l.id);
          return { id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, done: done.has(l.id), isPreview: l.isPreview, locked: !!lk?.locked, lockReason: lk?.reason ?? null, unlockAt: lk?.unlockAt ?? null };
        }),
      })),
      preview: false,
      completed: done.size, total: ids.length, lastLessonId: prog[0]?.lessonId ?? null, certificate: cert ? { code: cert.code } : null,
      libraryCount: allLessons(content).reduce((a, l) => a + (l.library?.length ?? 0), 0),
    };
  }

  private bodyHtml(versionId: string, l: VLesson) {
    const k = `${versionId}:${l.id}`;
    let h = htmlCache.get(k);
    if (h === undefined) { h = renderBody(l.body, l.bodyFormat); if (htmlCache.size > 5000) htmlCache.clear(); htmlCache.set(k, h); }
    return h;
  }

  /** Phụ đề của video gắn với bài (tra theo video, có hiệu lực ngay khi giảng viên thêm). */
  private async captionsOf(slug: string, l: VLesson) {
    if (!l.mediaKey) return [];
    const a = await this.prisma.mediaAsset.findFirst({ where: { hlsKey: l.mediaKey }, select: { captions: { orderBy: [{ isDefault: 'desc' }, { lang: 'asc' }] } } });
    return (a?.captions ?? []).map((x) => ({ id: x.id, lang: x.lang, label: x.label, isDefault: x.isDefault, src: `/api/learn/${slug}/lessons/${l.id}/captions/${x.id}.vtt` }));
  }

  /** Trạng thái điều kiện hoàn thành của một bài với một người học. */
  private async completionStatus(userId: string, l: VLesson, p: { watchedMap?: Uint8Array | null; startedAt?: Date | null } | null) {
    const rule = completionRule(l);
    const map = rule.minWatchPercent ? await fullMap(this.redis, p?.watchedMap, userId, l.id) : null;
    const watched = rule.minWatchPercent ? watchedPercent(map, l.durationSec) : null;
    const readRemainingSec = rule.minReadSec && p?.startedAt ? Math.max(0, rule.minReadSec - Math.floor((Date.now() - p.startedAt.getTime()) / 1000)) : rule.minReadSec;
    return { ...rule, watchedPercent: watched, readRemainingSec };
  }

  @Get('learn/:slug/lessons/:lessonId')
  async lesson(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    const { course: c, lesson: l, preview, lock } = await this.courseForLesson(slug, lessonId, user, { allowLocked: true });
    if (lock?.locked) return { id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, locked: true, lockReason: lock.reason, unlockAt: lock.unlockAt ?? null, preview: false };
    const playlistUrl = l.mediaKey ? `/api/media/${c.id}/${l.id}/master.m3u8?t=${signMedia(c.id, l.id, user.id)}` : null;
    const bodyHtml = this.bodyHtml(c.publishedVersionId!, l);
    const captions = await this.captionsOf(slug, l);
    if (preview) {
      // Học thử: chỉ xem nội dung; không ghi tiến độ, không mở lượt làm bài kiểm tra, không tải tài liệu đính kèm
      return {
        id: l.id, title: l.title, kind: l.kind, bodyHtml, durationSec: l.durationSec, playlistUrl, watermark: user.email, captions,
        resources: [], resourceCount: l.resources?.length ?? 0, library: [], libraryCount: l.library?.length ?? 0,
        positionSec: 0, done: false, preview: true,
        quiz: l.kind === 'QUIZ' && l.quiz ? { passPercent: l.quiz.passPercent, timeLimitSec: l.quiz.timeLimitSec, maxAttempts: l.quiz.maxAttempts, questionCount: l.quiz.questions.length, locked: true } : null,
      };
    }
    const p = await this.prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } } });
    // Vị trí xem mới nhất có thể còn trong Valkey chưa ghi xuống
    const hb = await this.redis.hget(hbKey(user.id), lessonId).catch(() => null);
    await this.prisma.$transaction(async (tx) => {
      await tx.lessonProgress.upsert({
        where: { userId_lessonId: { userId: user.id, lessonId } },
        update: p?.startedAt ? { updatedAt: new Date() } : { startedAt: new Date() }, create: { userId: user.id, lessonId, startedAt: new Date() },
      });
      // Nhật ký: mở bài (bỏ qua nếu vừa mở trong 5 phút, tránh trùng khi trang tải lại)
      const recent = await tx.learningEvent.findFirst({ where: { userId: user.id, objectId: lessonId, verb: 'launched', createdAt: { gt: new Date(Date.now() - 300_000) } }, select: { id: true } });
      if (!recent) await recordEvent(tx, { userId: user.id, verb: 'launched', objectType: 'lesson', objectId: l.id, objectName: l.title, courseId: c.id, versionId: c.publishedVersionId });
    });
    const p2 = p?.startedAt ? p : { ...p, startedAt: new Date() };
    let quiz = null;
    if (l.kind === 'QUIZ' && l.quiz) {
      const extra = await this.extraTime(user.id);
      const attempts = await this.prisma.attempt.findMany({ where: { userId: user.id, lessonId }, orderBy: { startedAt: 'desc' } });
      const open = attempts.find((a) => !a.submittedAt && a.deadlineAt > new Date());
      quiz = {
        passPercent: l.quiz.passPercent, timeLimitSec: Math.round(l.quiz.timeLimitSec * (100 + extra) / 100), extraTimePercent: extra, maxAttempts: l.quiz.maxAttempts,
        questionCount: l.quiz.questions.length + (l.quiz.drawRules ?? []).reduce((a, r) => a + r.count, 0),
        used: attempts.filter((a) => a.submittedAt).length, best: Math.max(0, ...attempts.map((a) => a.scorePercent ?? 0)),
        passed: attempts.some((a) => a.passed), openAttemptId: open?.id ?? null, pendingReview: attempts.some((a) => a.needsReview),
        history: attempts.filter((a) => a.submittedAt).map((a) => ({ id: a.id, scorePercent: a.scorePercent, passed: a.passed, submittedAt: a.submittedAt, needsReview: a.needsReview })),
      };
    }
    let assignment = null;
    if (l.kind === 'ASSIGNMENT' && l.assignment) {
      const subs = await this.prisma.submission.findMany({ where: { userId: user.id, lessonId }, orderBy: { submittedAt: 'desc' } });
      const appeals = await this.prisma.gradeAppeal.findMany({ where: { userId: user.id, itemId: { in: subs.map((x) => x.id) } } });
      assignment = {
        ...l.assignment, used: subs.length, passed: subs.some((x) => x.passed),
        submissions: subs.map((x) => this.submissionView(x, appeals.find((ap) => ap.itemId === x.id))),
      };
    }
    let pkg = null;
    if (l.kind === 'PACKAGE' && l.package) {
      const pa = await this.prisma.packageAttempt.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } } });
      const same = pa?.packageId === l.package.id;
      pkg = {
        standard: l.package.standard, title: l.package.title, graded: l.package.graded, passPercent: l.package.passPercent, contentOrigin: contentOrigin(),
        launchUrl: launchUrl({ u: user.id, l: l.id, c: c.id, k: l.package.id, v: c.publishedVersionId }) + (l.package.standard === 'CMI5' ? 'cmi5' : ''),
        status: same ? { completion: pa!.completion, success: pa!.success, scorePercent: pa!.scorePercent, totalSec: pa!.totalSec } : null,
      };
    }
    return {
      id: l.id, title: l.title, kind: l.kind, bodyHtml, durationSec: l.durationSec, package: pkg,
      playlistUrl, watermark: user.email, captions,
      resources: (l.resources ?? []).map((r) => ({ ...r, url: `/api/learn/${slug}/lessons/${l.id}/resources/${r.id}` })),
      library: await this.libraryOf(slug, l),
      positionSec: hb ? Number(hb) : p?.positionSec ?? 0, done: !!p?.completedAt, preview: false, quiz, assignment,
      completion: l.kind === 'QUIZ' || l.kind === 'ASSIGNMENT' || l.kind === 'PACKAGE' ? null : await this.completionStatus(user.id, l, p2),
    };
  }

  /**
   * Cấp lại chữ ký URL video. Chữ ký hết hạn sau 10 phút; trình phát xin chữ ký mới định kỳ
   * và khi gặp lỗi 403, nên xem video dài hoặc tạm dừng lâu vẫn xem tiếp được.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('learn/:slug/lessons/:lessonId/media-token')
  async mediaToken(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    const { course: c, lesson: l } = await this.courseForLesson(slug, lessonId, user);
    if (!l.mediaKey) throw new NotFoundException('Bài này không có video');
    return { t: signMedia(c.id, l.id, user.id), ttlSec: 600 };
  }

  /**
   * Nhịp tiến độ mỗi 15 giây: ghi vào Valkey, không chạm PostgreSQL.
   * Worker gộp và ghi xuống theo lô (vấn đề 2 trong thiết kế).
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('learn/:slug/lessons/:lessonId/heartbeat')
  async heartbeat(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Body() dto: HeartbeatDto, @CurrentUser() user: AuthUser) {
    const { lesson: l } = await this.openLesson(slug, lessonId, user);
    await this.redis.multi().hset(hbKey(user.id), lessonId, String(dto.positionSec)).sadd(HB_USERS, user.id).exec();
    if (l.kind !== 'VIDEO') return { ok: true };
    const map = await recordWatch(this.redis, user.id, lessonId, dto.positionSec, l.durationSec);
    const p = await this.prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } }, select: { watchedMap: true } });
    return { ok: true, watchedPercent: watchedPercent(orMaps(p?.watchedMap, map), l.durationSec) };
  }

  /** Hoàn thành bài (sự kiện quan trọng: ghi thẳng PostgreSQL và kiểm tra cấp chứng chỉ). */
  @Post('learn/:slug/lessons/:lessonId/complete')
  async complete(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Body() dto: CompleteDto, @CurrentUser() user: AuthUser) {
    const { course: c, lesson: l } = await this.openLesson(slug, lessonId, user);
    if (l.kind === 'QUIZ') throw new BadRequestException('Bài kiểm tra hoàn thành khi bạn làm đạt');
    if (l.kind === 'ASSIGNMENT') throw new BadRequestException('Bài tập hoàn thành khi giảng viên chấm đạt');
    if (l.kind === 'PACKAGE') throw new BadRequestException('Bài này hoàn thành theo kết quả nội dung báo về');
    const p = await this.prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } } });
    if (p?.completedAt) return { ok: true, completedCourse: await this.prisma.$transaction((tx) => checkCompletion(tx, this.outbox, user.id, c.id)) };
    // Điều kiện hoàn thành do máy chủ kiểm tra, không tin nút bấm phía trình duyệt
    if (l.kind === 'VIDEO' && dto.positionSec !== undefined) await recordWatch(this.redis, user.id, lessonId, dto.positionSec, l.durationSec);
    const st = await this.completionStatus(user.id, l, p);
    if (st.minWatchPercent && (st.watchedPercent ?? 0) < st.minWatchPercent) {
      throw new BadRequestException(`Bạn cần xem ít nhất ${st.minWatchPercent}% video mới hoàn thành được bài này (đã xem ${st.watchedPercent}%)`);
    }
    if (st.minReadSec && (!p?.startedAt || st.readRemainingSec > 0)) {
      throw new BadRequestException(`Bài này cần đọc ít nhất ${st.minReadSec} giây, còn ${p?.startedAt ? st.readRemainingSec : st.minReadSec} giây nữa`);
    }
    const completedCourse = await this.prisma.$transaction(async (tx) => {
      await tx.lessonProgress.upsert({
        where: { userId_lessonId: { userId: user.id, lessonId } }, update: { completedAt: new Date() },
        create: { userId: user.id, lessonId, completedAt: new Date() },
      });
      await recordEvent(tx, {
        userId: user.id, verb: 'completed', objectType: 'lesson', objectId: l.id, objectName: l.title, courseId: c.id, versionId: c.publishedVersionId,
        result: { completion: true, ...(st.watchedPercent !== null ? { extensions: { [`${(process.env.WEB_ORIGIN ?? '').replace(/\/$/, '')}/xapi/extensions/watched-percent`]: st.watchedPercent } } : {}) },
      });
      return checkCompletion(tx, this.outbox, user.id, c.id);
    });
    return { ok: true, completedCourse };
  }

  // ─── Bài kiểm tra ───

  /** Phần trăm thời gian cộng thêm quản trị cấp cho người học (hỗ trợ tiếp cận). */
  private async extraTime(userId: string) {
    return (await this.prisma.user.findUnique({ where: { id: userId }, select: { extraTimePercent: true } }))?.extraTimePercent ?? 0;
  }

  @Post('learn/:slug/lessons/:lessonId/attempts')
  async start(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    const { course: c, content, lesson: l } = await this.openLesson(slug, lessonId, user);
    if (l.kind !== 'QUIZ' || !l.quiz) throw new BadRequestException('Bài này không phải bài kiểm tra');
    const attempts = await this.prisma.attempt.findMany({ where: { userId: user.id, lessonId } });
    const open = attempts.find((a) => !a.submittedAt && a.deadlineAt > new Date());
    if (open) return this.attemptView(open); // nhiều tab: tiếp tục lượt đang làm, không tạo lượt mới
    if (attempts.filter((a) => a.submittedAt || a.deadlineAt <= new Date()).length >= l.quiz.maxAttempts) {
      throw new ConflictException(`Bạn đã dùng hết ${l.quiz.maxAttempts} lượt làm bài`);
    }
    const extra = await this.extraTime(user.id);
    const a = await this.prisma.$transaction(async (tx) => {
      // Đề của lượt này: câu cố định + câu rút từ ngân hàng, đã trộn; chụp lại để tải lại trang vẫn giữ nguyên
      const items = composeAttempt(l.quiz!, content.bank ?? []);
      const a = await tx.attempt.create({
        data: {
          id: newId(), userId: user.id, lessonId, courseId: c.id, versionId: c.publishedVersionId!,
          questions: { passPercent: l.quiz!.passPercent, partialCredit: !!l.quiz!.partialCredit, items } as any,
          deadlineAt: new Date(Date.now() + Math.round(l.quiz!.timeLimitSec * (100 + extra) / 100) * 1000),
        },
      });
      await recordEvent(tx, { userId: user.id, verb: 'attempted', objectType: 'lesson', objectId: l.id, objectName: l.title, courseId: c.id, versionId: c.publishedVersionId, result: { extensions: { attemptId: a.id } } });
      return a;
    });
    return this.attemptView(a);
  }

  private attemptView(a: any, appeal?: any) {
    const items = a.questions.items;
    const base = { id: a.id, deadlineAt: a.deadlineAt, serverNow: new Date(), answers: a.answers, submittedAt: a.submittedAt };
    if (!a.submittedAt) return { ...base, questions: stripAnswers(items) };
    // Đã nộp: mới trả đáp án đúng, giải thích, bài mẫu và điểm từng câu
    return {
      ...base, questions: items.map((q: any) => ({ ...stripAnswers([q])[0], correct: q.correct, explanation: q.explanation, explanationHtml: renderInline(q.explanation), sampleAnswer: q.data?.sampleAnswer ?? null, sampleAnswerHtml: renderInline(q.data?.sampleAnswer), ...(q.kind === 'MATCHING' ? { lefts: q.data?.lefts ?? [] } : {}) })),
      itemScores: a.itemScores ?? null, needsReview: a.needsReview, feedback: a.feedback ?? null,
      scorePercent: a.scorePercent, passed: a.passed, passPercent: a.questions.passPercent,
      appeal: appeal ? { status: appeal.status, reason: appeal.reason, response: appeal.response, newScore: appeal.newScore } : null,
    };
  }

  private submissionView(x: any, appeal?: any) {
    return {
      id: x.id, submittedAt: x.submittedAt, text: x.text, files: (x.files as any[]).map((f, i) => ({ index: i, filename: f.filename, sizeBytes: f.sizeBytes, url: `/api/learn/submissions/${x.id}/files/${i}` })),
      status: x.status, rubricScores: x.rubricScores, scorePercent: x.scorePercent, passed: x.passed, feedback: x.feedback, gradedAt: x.gradedAt,
      appeal: appeal ? { status: appeal.status, reason: appeal.reason, response: appeal.response, newScore: appeal.newScore } : null,
    };
  }

  private async ownAttempt(id: string, user: AuthUser) {
    const a = await this.prisma.attempt.findUnique({ where: { id } });
    if (!a || a.userId !== user.id) throw new NotFoundException('Không tìm thấy lượt làm bài');
    return a;
  }

  @Get('learn/attempts/:id')
  async getAttempt(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const a = await this.ownAttempt(id, user);
    return this.attemptView(a, await this.prisma.gradeAppeal.findFirst({ where: { itemId: id }, orderBy: { createdAt: 'desc' } }));
  }

  /** Tự lưu câu trả lời. Giờ làm bài tính ở máy chủ: quá hạn thì không nhận nữa. */
  @Patch('learn/attempts/:id')
  async save(@Param('id') id: string, @Body() dto: AnswersDto, @CurrentUser() user: AuthUser) {
    const a = await this.ownAttempt(id, user);
    if (a.submittedAt) throw new ConflictException('Bài đã nộp');
    if (a.deadlineAt < new Date()) throw new ConflictException('Đã hết giờ làm bài');
    await this.prisma.attempt.update({ where: { id }, data: { answers: (dto.answers ?? {}) as any } });
    return { ok: true };
  }

  /** Nộp bài lũy đẳng: nộp hai lần trả cùng kết quả. Sau hạn vẫn chấm phần đã lưu. */
  @Post('learn/attempts/:id/submit')
  async submit(@Param('id') id: string, @Body() dto: AnswersDto, @CurrentUser() user: AuthUser) {
    const res = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${id}::uuid FOR UPDATE`;
      const a = await tx.attempt.findUnique({ where: { id } });
      if (!a || a.userId !== user.id) throw new NotFoundException('Không tìm thấy lượt làm bài');
      if (a.submittedAt) return a;
      const late = a.deadlineAt.getTime() + 5000 < Date.now();
      const answers = (late || !dto.answers ? a.answers : dto.answers) as Answers;
      const snap = a.questions as any;
      const g = gradeAttempt(snap.items, answers, snap.passPercent, !!snap.partialCredit);
      const u = await tx.attempt.update({
        where: { id },
        data: { answers: answers as any, submittedAt: new Date(), scorePercent: g.scorePercent, passed: g.passed, itemScores: g.itemScores as any, needsReview: g.pending },
      });
      // Còn câu tự luận: chờ giảng viên chấm rồi mới có kết quả
      if (!g.pending) {
        const title = allLessons(await this.version(a.versionId)).find((x) => x.id === a.lessonId)?.title ?? 'Bài kiểm tra';
        await applyResult(tx, this.outbox, {
          userId: user.id, courseId: a.courseId, lessonId: a.lessonId, versionId: a.versionId, title, scorePercent: g.scorePercent!, passed: !!g.passed,
          duration: isoDuration((Date.now() - a.startedAt.getTime()) / 1000), extensions: { attemptId: a.id, earned: g.earned, max: g.max },
        });
      }
      return u;
    });
    return this.attemptView(res);
  }

  // ─── Phụ đề, bản chép lời, tài liệu đính kèm ───

  private async captionOf(slug: string, lessonId: string, captionId: string, user: AuthUser) {
    const { lesson: l } = await this.courseForLesson(slug, lessonId, user);
    if (!l.mediaKey) throw new NotFoundException('Bài này không có video');
    const cap = await this.prisma.caption.findFirst({ where: { id: captionId, mediaAsset: { hlsKey: l.mediaKey } } });
    if (!cap) throw new NotFoundException('Không tìm thấy phụ đề');
    return cap;
  }

  @Get('learn/:slug/lessons/:lessonId/captions/:file')
  async caption(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Param('file') file: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const m = /^([0-9a-f-]{36})\.vtt$/.exec(file);
    if (!m) throw new NotFoundException();
    const cap = await this.captionOf(slug, lessonId, m[1], user);
    res.type('text/vtt; charset=utf-8').setHeader('Cache-Control', 'private, max-age=300').setHeader('X-Content-Type-Options', 'nosniff')
      .send(await storage().getBuffer(cap.storageKey));
  }

  /** Bản chép lời: các câu phụ đề kèm mốc thời gian, để người học đọc và bấm vào để tua. */
  @Get('learn/:slug/lessons/:lessonId/transcript')
  async transcript(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Query('caption') captionId: string | undefined, @CurrentUser() user: AuthUser) {
    const { lesson: l } = await this.courseForLesson(slug, lessonId, user);
    const caps = await this.captionsOf(slug, l);
    const pick = caps.find((x) => x.id === captionId) ?? caps[0];
    if (!pick) return { caption: null, cues: [] };
    const cap = await this.captionOf(slug, lessonId, pick.id, user);
    const cues = parseCues((await storage().getBuffer(cap.storageKey)).toString('utf8')).map((c) => ({ start: c.start, end: c.end, text: plainCueText(c.text) }));
    return { caption: { id: cap.id, lang: cap.lang, label: cap.label }, cues };
  }

  /** Tải tài liệu đính kèm: cần quyền học (học thử không tải được); luôn trả về dạng tải xuống. */
  @Get('learn/:slug/lessons/:lessonId/resources/:resourceId')
  async resource(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Param('resourceId') resourceId: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const { lesson: l } = await this.openLesson(slug, lessonId, user);
    const r = l.resources?.find((x) => x.id === resourceId);
    if (!r) throw new NotFoundException('Không tìm thấy tài liệu');
    const row = await this.prisma.lessonResource.findUnique({ where: { id: r.id } });
    if (!row) throw new NotFoundException('Không tìm thấy tài liệu');
    const ascii = r.filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\w.\- ]+/g, '_');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(r.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    (await storage().get(row.storageKey)).pipe(res);
  }

  // ─── Tài liệu thư viện số (DSpace) ───

  /** Tài liệu thư viện của bài, liên kết mở đi qua LMS để ghi nhật ký học tập. */
  private async libraryOf(slug: string, l: VLesson) {
    const views = await this.lib.viewsFor(l.library ?? []);
    const open = (refId: string, fileId?: string) => `/api/learn/${slug}/lessons/${l.id}/library/${refId}/open${fileId ? `?file=${fileId}` : ''}`;
    return views.map((v) => ({
      ...v, itemUrl: v.itemUrl ? open(v.id) : null,
      files: v.files.map((f: any) => ({ ...f, url: f.url ? open(v.id, f.id) : null })),
    }));
  }

  /** Danh mục tài liệu thư viện của cả khóa, theo chương và bài. Bài chưa mở thì chỉ hiện thông tin, không có liên kết. */
  @Get('learn/:slug/library')
  async readingList(@Param('slug') slug: string, @CurrentUser() user: AuthUser) {
    const { course: c, content } = await this.courseWithAccess(slug, user);
    const locks = await this.locks(user.id, c.id, content);
    const sections = [];
    let total = 0;
    for (const s of content.sections) {
      const lessons = [];
      for (const l of s.lessons) {
        if (!l.library?.length) continue;
        const locked = !!locks.get(l.id)?.locked;
        const items = await this.libraryOf(slug, l);
        total += items.length;
        lessons.push({ id: l.id, title: l.title, locked, items: locked ? items.map((x: any) => ({ ...x, itemUrl: null, files: x.files.map((f: any) => ({ ...f, url: null })) })) : items });
      }
      if (lessons.length) sections.push({ id: s.id, title: s.title, lessons });
    }
    return { title: c.title, total, libraryName: await this.lib.displayName(), sections };
  }

  /**
   * Mở tài liệu thư viện: kiểm tra quyền học bài, ghi nhật ký "đã xem tài liệu" rồi chuyển sang thư viện.
   * Địa chỉ đích dựng từ địa chỉ thư viện đã cấu hình và mã UUID/handle đã kiểm tra, không lấy từ yêu cầu.
   */
  @Get('learn/:slug/lessons/:lessonId/library/:refId/open')
  async openLibrary(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Param('refId') refId: string, @Query('file') file: string | undefined, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const { course: c, lesson: l } = await this.openLesson(slug, lessonId, user);
    const entry = (l.library ?? []).find((x) => x.id === refId);
    const ref = entry ? await this.prisma.libraryRef.findUnique({ where: { id: refId } }) : null;
    if (!ref || ref.missing) throw new NotFoundException('Tài liệu không còn trên thư viện');
    const cfg = libraryConfig();
    if (!cfg) throw new NotFoundException('Thư viện số chưa được kết nối');
    const urls = await publicUrls(cfg);
    let target: string | null;
    if (file) {
      const f = (Array.isArray(ref.files) ? (ref.files as any[]) : []).find((x) => x?.id === file);
      if (!f || !isUuid(f.id)) throw new NotFoundException('Không tìm thấy tệp');
      target = fileLink(urls, f);
    } else target = itemLink(urls.ui, ref);
    if (!target) throw new NotFoundException('Thư viện chưa có địa chỉ để mở tài liệu');
    const recent = await this.prisma.learningEvent.findFirst({ where: { userId: user.id, objectId: ref.id, verb: 'experienced', createdAt: { gt: new Date(Date.now() - 300_000) } }, select: { id: true } });
    if (!recent) await recordEvent(this.prisma, { userId: user.id, verb: 'experienced', objectType: 'document', objectId: ref.id, objectName: ref.title.slice(0, 200), courseId: c.id, versionId: c.publishedVersionId, result: { extensions: { library: { itemId: ref.itemId, handle: ref.handle, file: file ?? null } } } });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, target);
  }

  // ─── Bài tập nộp file ───

  /** Nộp bài tập: tệp (theo định dạng và dung lượng giảng viên cho phép) và/hoặc bài viết. Mỗi lần nộp là một bản riêng. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('learn/:slug/lessons/:lessonId/submissions')
  @UseInterceptors(FilesInterceptor('files', 10, { dest: tmpdir(), limits: { fileSize: 100 * 1024 * 1024 } }))
  async submitWork(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @UploadedFiles() files: { path: string; originalname: string; size: number }[] | undefined, @Body() dto: SubmitWorkDto, @CurrentUser() user: AuthUser) {
    const fs = files ?? [];
    try {
      const { course: c, lesson: l } = await this.openLesson(slug, lessonId, user);
      const cfg = l.assignment;
      if (l.kind !== 'ASSIGNMENT' || !cfg) throw new BadRequestException('Bài này không phải bài tập');
      const text = (dto.text ?? '').trim();
      if (!fs.length && !text) throw new BadRequestException('Chưa có tệp hay bài viết nào để nộp');
      if (text && !cfg.allowText) throw new BadRequestException('Bài tập này chỉ nhận tệp');
      if (fs.length > cfg.maxFiles) throw new BadRequestException(`Nộp tối đa ${cfg.maxFiles} tệp`);
      for (const f of fs) {
        const name = fixName(f.originalname);
        const ext = extname(name).toLowerCase().replace('.', '');
        if (!cfg.allowedExt.includes(ext)) throw new BadRequestException(`Tệp "${name}" không đúng định dạng. Nhận: ${cfg.allowedExt.join(', ')}`);
        if (f.size > cfg.maxSizeMb * 1024 * 1024) throw new BadRequestException(`Tệp "${name}" lớn hơn ${cfg.maxSizeMb} MB`);
        if (!f.size) throw new BadRequestException(`Tệp "${name}" rỗng`);
      }
      const prev = await this.prisma.submission.findMany({ where: { userId: user.id, lessonId } });
      if (prev.some((x) => x.passed)) throw new ConflictException('Bài tập đã đạt, không cần nộp lại');
      if (prev.some((x) => x.status === 'SUBMITTED')) throw new ConflictException('Bài nộp trước đang chờ chấm');
      if (prev.length >= cfg.maxSubmissions) throw new ConflictException(`Bạn đã nộp đủ ${cfg.maxSubmissions} lần`);
      const id = newId();
      const stored: { key: string; filename: string; sizeBytes: number }[] = [];
      for (const [i, f] of fs.entries()) {
        const name = fixName(f.originalname).slice(0, 200);
        const key = `submissions/${id}/${i}${extname(name).toLowerCase()}`;
        await storage().put(key, createReadStream(f.path));
        stored.push({ key, filename: name, sizeBytes: f.size });
      }
      const x = await this.prisma.$transaction(async (tx) => {
        const x = await tx.submission.create({ data: { id, userId: user.id, lessonId, courseId: c.id, versionId: c.publishedVersionId!, files: stored as any, text } });
        await recordEvent(tx, { userId: user.id, verb: 'attempted', objectType: 'lesson', objectId: l.id, objectName: l.title, courseId: c.id, versionId: c.publishedVersionId, result: { extensions: { submissionId: id, files: stored.length } } });
        return x;
      });
      return this.submissionView(x);
    } finally {
      for (const f of fs) await rm(f.path, { force: true });
    }
  }

  /** Trạng thái bài gói nội dung (trang học hỏi định kỳ với cmi5, vì AU gửi kết quả thẳng về kho xAPI). */
  @Get('learn/:slug/lessons/:lessonId/package-status')
  async packageStatus(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    const { lesson: l } = await this.openLesson(slug, lessonId, user);
    const pa = await this.prisma.packageAttempt.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } } });
    const p = await this.prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } } });
    if (!pa || pa.packageId !== l.package?.id) return { completion: null, success: null, scorePercent: null, done: !!p?.completedAt };
    return { completion: pa.completion, success: pa.success, scorePercent: pa.scorePercent, totalSec: pa.totalSec, done: !!p?.completedAt };
  }

  /** Tải lại tệp mình đã nộp. */
  @Get('learn/submissions/:id/files/:index')
  async submissionFile(@Param('id') id: string, @Param('index') index: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const x = await this.prisma.submission.findUnique({ where: { id } });
    if (!x || x.userId !== user.id) throw new NotFoundException('Không tìm thấy bài nộp');
    const f = (x.files as any[])[Number(index)];
    if (!f) throw new NotFoundException();
    sendDownload(res, f.filename);
    (await storage().get(f.key)).pipe(res);
  }

  // ─── Điểm và phúc khảo ───

  /** Bảng điểm của chính người học trong khóa: điểm cao nhất từng bài có điểm, điểm tổng có trọng số. */
  @Get('learn/:slug/grades')
  async grades(@Param('slug') slug: string, @CurrentUser() user: AuthUser) {
    const { course: c, content } = await this.courseWithAccess(slug, user);
    const ids = allLessons(content).map((l) => l.id);
    const g = weightedGrade(content, (await bestScores(this.prisma, [user.id], ids)).get(user.id));
    return { ...g, minGradePercent: content.settings?.minGradePercent ?? null, courseId: c.id };
  }

  /** Xin phúc khảo một lượt làm bài kiểm tra hoặc một bài tập đã chấm. Mỗi bài chỉ có một yêu cầu đang mở. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('learn/:itemType/:id/appeal')
  async appeal(@Param('itemType') itemType: string, @Param('id') id: string, @Body() dto: AppealDto, @CurrentUser() user: AuthUser) {
    let item: any;
    if (itemType === 'attempts') item = await this.prisma.attempt.findUnique({ where: { id } });
    else if (itemType === 'submissions') item = await this.prisma.submission.findUnique({ where: { id } });
    else throw new NotFoundException();
    if (!item || item.userId !== user.id) throw new NotFoundException('Không tìm thấy bài');
    if (item.scorePercent === null || item.scorePercent === undefined) throw new BadRequestException('Bài chưa có điểm nên chưa phúc khảo được');
    if (await this.prisma.gradeAppeal.findFirst({ where: { itemId: id, status: 'OPEN' } })) throw new ConflictException('Bài này đã có yêu cầu phúc khảo đang chờ');
    if ((await this.prisma.gradeAppeal.count({ where: { itemId: id } })) >= 1) throw new ConflictException('Mỗi bài chỉ được phúc khảo một lần');
    const ap = await this.prisma.gradeAppeal.create({
      data: { id: newId(), userId: user.id, courseId: item.courseId, lessonId: item.lessonId, itemType: itemType === 'attempts' ? 'attempt' : 'submission', itemId: id, reason: dto.reason, oldScore: item.scorePercent },
    });
    return { id: ap.id, status: ap.status };
  }

  // ─── Nhật ký học tập (xAPI) của chính người học ───

  @Get('me/learning-records')
  async myRecords(@CurrentUser() user: AuthUser) {
    const evs = await this.prisma.learningEvent.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 500 });
    return evs.map((e) => toStatement(e, user.fullName));
  }

  // ─── Ghi chú và hỏi đáp ───

  @Get('learn/:slug/lessons/:lessonId/notes')
  async notes(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    await this.courseWithAccess(slug, user);
    return this.prisma.lessonNote.findMany({ where: { userId: user.id, lessonId }, orderBy: { createdAt: 'desc' } });
  }

  @Post('learn/:slug/lessons/:lessonId/notes')
  async addNote(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Body() dto: NoteDto, @CurrentUser() user: AuthUser) {
    const { content } = await this.courseWithAccess(slug, user);
    this.lessonOf(content, lessonId);
    return this.prisma.lessonNote.create({ data: { id: newId(), userId: user.id, lessonId, body: dto.body, positionSec: dto.positionSec ?? 0 } });
  }

  @Delete('learn/notes/:id')
  async deleteNote(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const r = await this.prisma.lessonNote.deleteMany({ where: { id, userId: user.id } });
    if (!r.count) throw new NotFoundException();
    return { ok: true };
  }

  @Get('learn/:slug/lessons/:lessonId/discussions')
  async discussions(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    await this.courseWithAccess(slug, user);
    const all = await this.prisma.discussion.findMany({ where: { lessonId }, orderBy: { createdAt: 'asc' } });
    return all.filter((d) => !d.parentId).reverse().map((d) => ({ ...d, replies: all.filter((r) => r.parentId === d.id) }));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('learn/:slug/lessons/:lessonId/discussions')
  async post(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @Body() dto: PostDto, @CurrentUser() user: AuthUser) {
    const { course: c, content } = await this.courseWithAccess(slug, user);
    this.lessonOf(content, lessonId);
    if (dto.parentId) {
      const p = await this.prisma.discussion.findUnique({ where: { id: dto.parentId } });
      if (!p || p.lessonId !== lessonId || p.parentId) throw new BadRequestException('Không trả lời được câu này');
    }
    return this.prisma.discussion.create({
      data: { id: newId(), courseId: c.id, lessonId, userId: user.id, authorName: user.fullName, isStaff: user.role !== 'LEARNER', parentId: dto.parentId, body: dto.body },
    });
  }

  // ─── Khóa của tôi, chứng chỉ ───

  @Get('me/courses')
  async myCourses(@CurrentUser() user: AuthUser) {
    const ens = await this.enroll.activeForUser(user.id);
    const byCourse = new Map<string, { course: any; sources: string[]; expiresAt: Date | null }>();
    for (const e of ens) {
      const cur = byCourse.get(e.courseId) ?? { course: e.course, sources: [], expiresAt: e.expiresAt };
      cur.sources.push(e.source);
      if (!e.expiresAt) cur.expiresAt = null;
      byCourse.set(e.courseId, cur);
    }
    const certs = await this.prisma.certificate.findMany({ where: { userId: user.id, revokedAt: null } });
    const out = [];
    for (const { course, sources, expiresAt } of byCourse.values()) {
      if (!course.publishedVersionId) continue;
      const lessons = allLessons(await this.version(course.publishedVersionId));
      const prog = await this.prisma.lessonProgress.findMany({ where: { userId: user.id, lessonId: { in: lessons.map((l) => l.id) } }, orderBy: { updatedAt: 'desc' } });
      const done = prog.filter((p) => p.completedAt).length;
      const last = lessons.find((l) => l.id === prog[0]?.lessonId);
      out.push({
        slug: course.slug, title: course.title, instructor: course.instructor, coverColor: course.coverColor, category: course.category, accessMode: course.accessMode,
        sources: [...new Set(sources)], expiresAt, completed: done, total: lessons.length,
        lastActivity: prog[0]?.updatedAt ?? null, lastLesson: last ? { id: last.id, title: last.title } : null,
        certificate: certs.find((x) => x.courseId === course.id)?.code ?? null,
      });
    }
    return out.sort((a, b) => +new Date(b.lastActivity ?? 0) - +new Date(a.lastActivity ?? 0));
  }

  @Get('me/certificates')
  async myCerts(@CurrentUser() user: AuthUser) {
    return (await this.prisma.certificate.findMany({ where: { userId: user.id }, orderBy: { issuedAt: 'desc' } })).map((c) => ({ code: c.code, issuedAt: c.issuedAt, ...(c.snapshot as object), hasPdf: !!c.pdfKey, revokedAt: c.revokedAt }));
  }

  /** Trang xác minh công khai: ai có mã đều kiểm tra được chứng chỉ là thật. */
  @Public() @Get('certificates/:code')
  async verify(@Param('code') code: string) {
    const c = await this.prisma.certificate.findUnique({ where: { code } });
    if (!c) throw new NotFoundException('Không tìm thấy chứng chỉ với mã này');
    return { code: c.code, issuedAt: c.issuedAt, ...(c.snapshot as object), hasPdf: !!c.pdfKey && !c.revokedAt, courseId: c.courseId, revokedAt: c.revokedAt, revokeReason: c.revokedAt ? 'Chứng chỉ đã bị thu hồi' : null };
  }

  @Public() @Get('certificates/:code/pdf')
  async pdf(@Param('code') code: string, @Res() res: Response) {
    const c = await this.prisma.certificate.findUnique({ where: { code } });
    if (c?.revokedAt) throw new GoneException('Chứng chỉ đã bị thu hồi');
    if (!c?.pdfKey) throw new NotFoundException('Chứng chỉ đang được tạo, thử lại sau ít phút');
    res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="chung-chi-${code}.pdf"`);
    (await storage().get(c.pdfKey)).pipe(res);
  }

  // ─── Media HLS (AES-128) ───
  // Danh sách phát và đoạn video: chỉ cần chữ ký trong URL (giống CDN), không tính vào hạn mức yêu cầu
  // (một đoạn 6 giây là một yêu cầu; cả lớp xem chung một IP công ty sẽ chạm hạn mức theo IP).
  // Khóa giải mã: kiểm tra lại cả phiên đăng nhập và quyền học.

  private async mediaKeyFor(courseId: string, lessonId: string, t: string) {
    const v = verifyMedia(courseId, lessonId, t ?? '');
    if (!v) throw new ForbiddenException('URL hết hạn hoặc không hợp lệ');
    const c = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!c?.publishedVersionId) throw new NotFoundException();
    const l = allLessons(await this.version(c.publishedVersionId)).find((x) => x.id === lessonId);
    if (!l?.mediaKey) throw new NotFoundException();
    return { mediaKey: l.mediaKey, userId: v.userId, courseId, previewOk: l.isPreview && c.accessMode !== 'PRIVATE' };
  }

  @Public() @SkipThrottle() @Get('media/:courseId/:lessonId/master.m3u8')
  async master(@Param('courseId') courseId: string, @Param('lessonId') lessonId: string, @Query('t') t: string, @Res() res: Response) {
    const { mediaKey } = await this.mediaKeyFor(courseId, lessonId, t);
    const q = `?t=${encodeURIComponent(t)}`;
    const m = (await storage().getBuffer(`${mediaKey}/master.m3u8`)).toString('utf8')
      .replace(/^(v\d+)\/index\.m3u8$/gm, `/api/media/${courseId}/${lessonId}/$1/index.m3u8${q}`);
    res.type('application/vnd.apple.mpegurl').setHeader('Cache-Control', 'private, no-store').send(m);
  }

  @Get('media/:courseId/:lessonId/key')
  async key(@Param('courseId') courseId: string, @Param('lessonId') lessonId: string, @Query('t') t: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const { mediaKey, userId, previewOk } = await this.mediaKeyFor(courseId, lessonId, t);
    // Bài học thử: người đăng nhập nào cũng lấy được khóa (vẫn phải đúng người được ký URL); bài khác cần quyền học
    if (userId !== user.id || !(previewOk || (await this.enroll.hasAccess(user.id, courseId)))) throw new ForbiddenException();
    if (!previewOk) {
      const c = await this.prisma.course.findUniqueOrThrow({ where: { id: courseId } });
      await this.assertOpen(user.id, courseId, await this.version(c.publishedVersionId!), lessonId);
    }
    // Khóa nằm trong cơ sở dữ liệu, đã mã hóa bằng khóa chủ; không đọc từ kho file
    const asset = await this.prisma.mediaAsset.findFirst({ where: { hlsKey: mediaKey }, select: { encKey: true } });
    if (!asset?.encKey) throw new NotFoundException('Video chưa sẵn sàng, thử lại sau ít phút');
    res.type('application/octet-stream').setHeader('Cache-Control', 'private, no-store').send(openMediaKey(asset.encKey));
  }

  @Public() @SkipThrottle() @Get('media/:courseId/:lessonId/:variant/index.m3u8')
  async variant(@Param('courseId') courseId: string, @Param('lessonId') lessonId: string, @Param('variant') variant: string, @Query('t') t: string, @Res() res: Response) {
    if (!/^v\d+$/.test(variant)) throw new NotFoundException();
    const { mediaKey } = await this.mediaKeyFor(courseId, lessonId, t);
    const q = `?t=${encodeURIComponent(t)}`;
    const raw = (await storage().getBuffer(`${mediaKey}/${variant}/index.m3u8`)).toString('utf8')
      .replace(/URI="[^"]*"/, `URI="/api/media/${courseId}/${lessonId}/key${q}"`);
    const m = await segmentUrls(raw, `${mediaKey}/${variant}`, `/api/media/${courseId}/${lessonId}/${variant}`, q);
    res.type('application/vnd.apple.mpegurl').setHeader('Cache-Control', 'private, no-store').send(m);
  }

  @Public() @SkipThrottle() @Get('media/:courseId/:lessonId/:variant/:seg')
  async segment(@Param('courseId') courseId: string, @Param('lessonId') lessonId: string, @Param('variant') variant: string, @Param('seg') seg: string, @Query('t') t: string, @Res() res: Response) {
    if (!/^v\d+$/.test(variant) || !/^seg_\d+\.ts$/.test(seg)) throw new NotFoundException();
    const { mediaKey } = await this.mediaKeyFor(courseId, lessonId, t);
    res.type('video/mp2t').setHeader('Cache-Control', 'private, max-age=600');
    (await storage().get(`${mediaKey}/${variant}/${seg}`)).pipe(res);
  }
}

/**
 * Địa chỉ các đoạn video trong danh sách phát. Đoạn đã mã hóa AES-128, khóa vẫn chỉ lấy qua API có kiểm tra quyền, nên:
 * - mặc định (MEDIA_SEGMENTS=api): đi qua API như cũ
 * - MEDIA_CDN_BASE=https://cdn...: đọc từ CDN đặt trước kho (bộ nhớ đệm ở biên, API không phải chuyển dữ liệu video)
 * - MEDIA_SEGMENTS=signed với kho S3: URL có chữ ký đọc thẳng từ kho, hạn 6 giờ
 */
async function segmentUrls(playlist: string, storePrefix: string, apiPrefix: string, q: string) {
  const cdn = process.env.MEDIA_CDN_BASE?.replace(/\/+$/, '');
  const signed = process.env.MEDIA_SEGMENTS === 'signed' && storage().signedGetUrl;
  const lines = playlist.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/^seg_\d+\.ts$/.test(lines[i])) continue;
    lines[i] = cdn ? `${cdn}/${storePrefix}/${lines[i]}`
      : signed ? await storage().signedGetUrl!(`${storePrefix}/${lines[i]}`, 6 * 3600)
      : `${apiPrefix}/${lines[i]}${q}`;
  }
  return lines.join('\n');
}

/** Thời lượng dạng ISO 8601 (PT1M30S) cho trường result.duration của xAPI. */
function isoDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}${r || (!h && !m) ? `${r}S` : ''}`;
}

/** Multer giải mã tên tệp theo latin1: đổi lại sang UTF-8 để giữ dấu tiếng Việt. */
function fixName(n: string) { try { const u = Buffer.from(n, 'latin1').toString('utf8'); return u.includes('\uFFFD') ? n : u; } catch { return n; } }

/** Trả tệp về dạng tải xuống (không hiển thị trong trình duyệt), giữ tên tiếng Việt. */
export function sendDownload(res: Response, filename: string) {
  const ascii = filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
}
