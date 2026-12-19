import {
  Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query, Res,
} from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, Min } from 'class-validator';
import type { Response } from 'express';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { CurrentUser, Public, type AuthUser } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import { signMedia, verifyMedia } from './media-token.js';

class ProgressDto {
  @IsOptional() @IsInt() @Min(0) positionSec?: number;
  @IsOptional() @IsBoolean() completed?: boolean;
}

const storageDir = () => resolve(process.env.STORAGE_DIR ?? './storage');

@Controller()
export class LearningController {
  constructor(private prisma: PrismaService, private enroll: EnrollmentService) {}

  private async courseWithAccess(slug: string, user: AuthUser) {
    const c = await this.prisma.course.findUnique({
      where: { slug },
      include: { sections: { orderBy: { position: 'asc' }, include: { lessons: { orderBy: { position: 'asc' } } } } },
    });
    if (!c) throw new NotFoundException('Không tìm thấy khóa học');
    if (!(await this.enroll.hasAccess(user.id, c.id))) throw new ForbiddenException('Bạn chưa có quyền học khóa này');
    return c;
  }

  /** Trang học: mục lục + tiến độ của người học. */
  @Get('learn/:slug')
  async course(@Param('slug') slug: string, @CurrentUser() user: AuthUser) {
    const c = await this.courseWithAccess(slug, user);
    const ids = c.sections.flatMap((s) => s.lessons.map((l) => l.id));
    const prog = await this.prisma.lessonProgress.findMany({ where: { userId: user.id, lessonId: { in: ids } } });
    const done = new Set(prog.filter((p) => p.completedAt).map((p) => p.lessonId));
    return {
      id: c.id, slug: c.slug, title: c.title, coverColor: c.coverColor,
      sections: c.sections.map((s) => ({
        id: s.id, title: s.title,
        lessons: s.lessons.map((l) => ({ id: l.id, title: l.title, kind: l.kind, durationSec: l.durationSec, done: done.has(l.id) })),
      })),
      completed: done.size, total: ids.length,
    };
  }

  @Get('learn/:slug/lessons/:lessonId')
  async lesson(@Param('slug') slug: string, @Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    const c = await this.courseWithAccess(slug, user);
    const l = c.sections.flatMap((s) => s.lessons).find((x) => x.id === lessonId);
    if (!l) throw new NotFoundException('Không tìm thấy bài học');
    const p = await this.prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId: user.id, lessonId } } });
    return {
      id: l.id, title: l.title, kind: l.kind, body: l.body, durationSec: l.durationSec,
      // URL danh sách phát HLS có chữ ký, hết hạn sau 5 phút
      playlistUrl: l.mediaKey ? `/api/media/${l.id}/index.m3u8?t=${signMedia(l.id, user.id)}` : null,
      positionSec: p?.positionSec ?? 0, done: !!p?.completedAt,
    };
  }

  @Post('learn/lessons/:lessonId/progress')
  async progress(@Param('lessonId') lessonId: string, @Body() dto: ProgressDto, @CurrentUser() user: AuthUser) {
    const l = await this.prisma.lesson.findUnique({ where: { id: lessonId }, include: { section: true } });
    if (!l || !(await this.enroll.hasAccess(user.id, l.section.courseId))) throw new ForbiddenException();
    const completedAt = dto.completed ? new Date() : undefined;
    await this.prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      update: { positionSec: dto.positionSec ?? undefined, ...(completedAt ? { completedAt } : {}) },
      create: { userId: user.id, lessonId, positionSec: dto.positionSec ?? 0, completedAt: completedAt ?? null },
    });
    return { ok: true };
  }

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
    const out = [];
    for (const { course, sources, expiresAt } of byCourse.values()) {
      const lessons = await this.prisma.lesson.findMany({ where: { section: { courseId: course.id } }, select: { id: true } });
      const done = await this.prisma.lessonProgress.count({
        where: { userId: user.id, lessonId: { in: lessons.map((l) => l.id) }, completedAt: { not: null } },
      });
      out.push({
        slug: course.slug, title: course.title, coverColor: course.coverColor, accessMode: course.accessMode,
        sources: [...new Set(sources)], expiresAt, completed: done, total: lessons.length,
      });
    }
    return out;
  }

  // ─── Media HLS (AES-128) ───
  // Danh sách phát và đoạn video: chỉ cần chữ ký trong URL (giống CDN).
  // Khóa giải mã: kiểm tra lại cả phiên đăng nhập và quyền học.

  @Public() @Get('media/:lessonId/index.m3u8')
  async playlist(@Param('lessonId') lessonId: string, @Query('t') t: string, @Res() res: Response) {
    const v = verifyMedia(lessonId, t ?? '');
    const l = v && (await this.prisma.lesson.findUnique({ where: { id: lessonId } }));
    if (!v || !l?.mediaKey) throw new ForbiddenException('URL hết hạn hoặc không hợp lệ');
    let m3u8 = await readFile(join(storageDir(), l.mediaKey, 'index.m3u8'), 'utf8');
    const q = `?t=${encodeURIComponent(t)}`;
    m3u8 = m3u8
      .replace(/URI="[^"]*"/, `URI="/api/media/${lessonId}/key${q}"`)
      .replace(/^(seg_\d+\.ts)$/gm, `/api/media/${lessonId}/$1${q}`);
    res.type('application/vnd.apple.mpegurl').setHeader('Cache-Control', 'private, no-store').send(m3u8);
  }

  @Get('media/:lessonId/key')
  async key(@Param('lessonId') lessonId: string, @Query('t') t: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const v = verifyMedia(lessonId, t ?? '');
    const l = await this.prisma.lesson.findUnique({ where: { id: lessonId }, include: { section: true } });
    if (!v || v.userId !== user.id || !l?.mediaKey) throw new ForbiddenException();
    if (!(await this.enroll.hasAccess(user.id, l.section.courseId))) throw new ForbiddenException();
    const key = await readFile(join(storageDir(), l.mediaKey, 'enc.key'));
    res.type('application/octet-stream').setHeader('Cache-Control', 'private, no-store').send(key);
  }

  @Public() @Get('media/:lessonId/:seg')
  async segment(@Param('lessonId') lessonId: string, @Param('seg') seg: string, @Query('t') t: string, @Res() res: Response) {
    if (!/^seg_\d+\.ts$/.test(seg)) throw new NotFoundException();
    const v = verifyMedia(lessonId, t ?? '');
    const l = v && (await this.prisma.lesson.findUnique({ where: { id: lessonId } }));
    if (!v || !l?.mediaKey) throw new ForbiddenException();
    res.type('video/mp2t').sendFile(join(storageDir(), l.mediaKey, seg));
  }
}
