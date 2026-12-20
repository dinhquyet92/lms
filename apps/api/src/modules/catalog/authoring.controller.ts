import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { PrismaService } from '../../common/prisma.service.js';
import { publishCourse } from './version.js';
import { courseForEdit, ownedCourses } from '../../common/ownership.js';

class CreateCourseDto {
  @IsString() @MinLength(3) @MaxLength(160) title: string;
}
class UpdateCourseDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(160) title?: string;
  @IsOptional() @IsString() @MaxLength(300) summary?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsString() @MaxLength(100) instructor?: string;
  @IsOptional() @IsString() @MaxLength(60) category?: string;
  @IsOptional() @IsIn(['Cơ bản', 'Trung cấp', 'Nâng cao']) level?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) coverColor?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(200, { each: true }) outcomes?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @MaxLength(200, { each: true }) requirements?: string[];
  @IsOptional() @IsIn(['FREE', 'PAID', 'PRIVATE']) accessMode?: 'FREE' | 'PAID' | 'PRIVATE';
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) priceVnd?: number;
  /** Giảng viên phụ trách; chỉ quản trị đổi được. */
  @IsOptional() @IsUUID() ownerId?: string;
}
class TitleDto {
  @IsString() @MinLength(1) @MaxLength(200) title: string;
}
class NewLessonDto extends TitleDto {
  @IsIn(['VIDEO', 'TEXT', 'QUIZ']) kind: 'VIDEO' | 'TEXT' | 'QUIZ';
}
class UpdateLessonDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(50_000) body?: string;
  @IsOptional() @IsInt() @Min(0) @Max(86_400) durationSec?: number;
  @IsOptional() @IsBoolean() isPreview?: boolean;
  @IsOptional() @IsUUID() mediaAssetId?: string;
}
class MoveDto {
  @IsIn(['up', 'down']) dir: 'up' | 'down';
}
class OptionDto {
  @IsString() @MaxLength(40) id: string;
  @IsString() @MinLength(1) @MaxLength(500) text: string;
}
class QuestionDto {
  @IsIn(['SINGLE', 'MULTIPLE']) kind: 'SINGLE' | 'MULTIPLE';
  @IsString() @MinLength(1) @MaxLength(2000) text: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(8) @ValidateNested({ each: true }) @Type(() => OptionDto) options: OptionDto[];
  @IsArray() @ArrayMinSize(1) @IsString({ each: true }) correct: string[];
  @IsOptional() @IsString() @MaxLength(2000) explanation?: string;
}
class QuizDto {
  @IsInt() @Min(0) @Max(100) passPercent: number;
  @IsInt() @Min(60) @Max(14_400) timeLimitSec: number;
  @IsInt() @Min(1) @Max(20) maxAttempts: number;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => QuestionDto) questions: QuestionDto[];
}

const slugify = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

/** Soạn khóa học (back-office). Mọi thay đổi ghi vào bản nháp; người học chỉ thấy khi xuất bản. */
@Roles('INSTRUCTOR')
@Controller('admin')
export class AuthoringController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  private touch(courseId: string) {
    return this.prisma.course.update({ where: { id: courseId }, data: { hasDraftChanges: true } });
  }
  /** Chương còn hiệu lực (chưa xóa) của khóa mà người này được sửa. */
  private async courseOfSection(sectionId: string, u: AuthUser) {
    const s = await this.prisma.section.findUnique({ where: { id: sectionId } });
    if (!s || s.deletedAt) throw new NotFoundException('Không tìm thấy chương');
    await courseForEdit(this.prisma, u, s.courseId);
    return s;
  }
  /** Bài còn hiệu lực (chưa xóa) của khóa mà người này được sửa. */
  private async lessonWithCourse(lessonId: string, u: AuthUser) {
    const l = await this.prisma.lesson.findUnique({ where: { id: lessonId }, include: { section: true } });
    if (!l || l.deletedAt || l.section.deletedAt) throw new NotFoundException('Không tìm thấy bài học');
    await courseForEdit(this.prisma, u, l.section.courseId);
    return l;
  }

  @Get('courses')
  async list(@CurrentUser() u: AuthUser) {
    const cs = await this.prisma.course.findMany({
      where: ownedCourses(u),
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { enrollments: true } }, versions: { select: { id: true, number: true, lessonCount: true } } },
    });
    return cs.map((c) => {
      const v = c.versions.find((x) => x.id === c.publishedVersionId);
      return {
        id: c.id, slug: c.slug, title: c.title, accessMode: c.accessMode, priceVnd: c.priceVnd, status: c.status, coverColor: c.coverColor,
        category: c.category, instructor: c.instructor, enrollments: c._count.enrollments, lessons: v?.lessonCount ?? 0,
        version: v?.number ?? null, hasDraftChanges: c.hasDraftChanges, updatedAt: c.updatedAt,
      };
    });
  }

  @Post('courses')
  async create(@Body() dto: CreateCourseDto, @CurrentUser() u: AuthUser) {
    let slug = slugify(dto.title) || 'khoa-hoc';
    if (await this.prisma.course.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36)}`;
    const platform = await this.prisma.organization.findFirst({ where: { isPlatform: true } });
    const c = await this.prisma.course.create({
      data: {
        id: newId(), orgId: platform?.id ?? u.orgId!, slug, title: dto.title, summary: '', description: '', instructor: u.fullName, ownerId: u.id,
        accessMode: 'PAID', priceVnd: 0n, outcomes: [], requirements: [],
        sections: { create: [{ id: newId(), title: 'Chương 1', position: 0 }] },
      },
    });
    await this.audit.log(u, 'course.create', 'Course', c.id, { title: dto.title });
    return { id: c.id, slug: c.slug };
  }

  @Get('courses/:id')
  async get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const c = await this.prisma.course.findUnique({
      where: { id },
      include: {
        sections: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { lessons: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { quiz: { include: { questions: { orderBy: { position: 'asc' } } } } } } } },
        versions: { orderBy: { number: 'desc' }, select: { id: true, number: true, lessonCount: true, totalSec: true, publishedAt: true } },
        _count: { select: { enrollments: true } },
      },
    });
    if (!c) throw new NotFoundException('Không tìm thấy khóa học');
    const assetIds = c.sections.flatMap((s) => s.lessons.map((l) => l.mediaAssetId)).filter(Boolean) as string[];
    const assets = await this.prisma.mediaAsset.findMany({ where: { id: { in: assetIds } }, omit: { encKey: true } });
    const owner = c.ownerId ? await this.prisma.user.findUnique({ where: { id: c.ownerId }, select: { id: true, fullName: true, email: true } }) : null;
    return {
      ...c, enrollments: c._count.enrollments, owner,
      sections: c.sections.map((s) => ({
        ...s, lessons: s.lessons.map((l) => ({ ...l, media: assets.find((a) => a.id === l.mediaAssetId) ?? null })),
      })),
    };
  }

  @Patch('courses/:id')
  async update(@Param('id') id: string, @Body() dto: UpdateCourseDto, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    if (dto.ownerId !== undefined) {
      if (u.role !== 'ADMIN') throw new ForbiddenException('Chỉ quản trị đổi được giảng viên phụ trách');
      const o = await this.prisma.user.findUnique({ where: { id: dto.ownerId } });
      if (!o || o.deletedAt || !['INSTRUCTOR', 'ADMIN'].includes(o.role)) throw new BadRequestException('Người phụ trách phải là giảng viên hoặc quản trị');
    }
    const data: any = { ...dto, hasDraftChanges: true };
    if (dto.priceVnd !== undefined) data.priceVnd = BigInt(dto.priceVnd);
    // Chế độ truy cập và giá có hiệu lực ngay (không cần xuất bản lại nội dung)
    await this.prisma.course.update({ where: { id }, data });
    await this.audit.log(u, 'course.update', 'Course', id, dto);
    return { ok: true };
  }

  @Post('courses/:id/publish')
  async publish(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const v = await this.prisma.$transaction((tx) => publishCourse(tx, id, u.id));
    await this.audit.log(u, 'course.publish', 'Course', id, { version: v.number });
    return { ok: true, version: v.number };
  }

  @Post('courses/:id/unpublish')
  async unpublish(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    await this.prisma.course.update({ where: { id }, data: { status: 'DRAFT' } });
    await this.audit.log(u, 'course.unpublish', 'Course', id);
    return { ok: true };
  }

  @Post('courses/:id/sections')
  async addSection(@Param('id') id: string, @Body() dto: TitleDto, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const last = await this.prisma.section.findFirst({ where: { courseId: id }, orderBy: { position: 'desc' } });
    const n = (last?.position ?? -1) + 1;
    const s = await this.prisma.section.create({ data: { id: newId(), courseId: id, title: dto.title, position: n } });
    await this.touch(id);
    return { id: s.id };
  }

  @Patch('sections/:id')
  async renameSection(@Param('id') id: string, @Body() dto: TitleDto, @CurrentUser() u: AuthUser) {
    await this.courseOfSection(id, u);
    const s = await this.prisma.section.update({ where: { id }, data: { title: dto.title } });
    await this.touch(s.courseId);
    return { ok: true };
  }

  @Delete('sections/:id')
  async deleteSection(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const s = await this.courseOfSection(id, u);
    // Xóa mềm: chương và bài chỉ bị ẩn khỏi bản nháp. Tiến độ người học gắn với mã bài nên được giữ nguyên;
    // phiên bản đang bán không đổi cho đến khi xuất bản lại.
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.lesson.updateMany({ where: { sectionId: id, deletedAt: null }, data: { deletedAt: now } }),
      this.prisma.section.update({ where: { id }, data: { deletedAt: now } }),
    ]);
    await this.touch(s.courseId);
    return { ok: true };
  }

  @Post('sections/:id/lessons')
  async addLesson(@Param('id') id: string, @Body() dto: NewLessonDto, @CurrentUser() u: AuthUser) {
    const s = await this.courseOfSection(id, u);
    const last = await this.prisma.lesson.findFirst({ where: { sectionId: id }, orderBy: { position: 'desc' } });
    const n = (last?.position ?? -1) + 1;
    const l = await this.prisma.lesson.create({
      data: {
        id: newId(), sectionId: id, title: dto.title, kind: dto.kind, position: n,
        ...(dto.kind === 'QUIZ' ? { quiz: { create: { id: newId() } } } : {}),
      },
    });
    await this.touch(s.courseId);
    return { id: l.id };
  }

  @Patch('lessons/:id')
  async updateLesson(@Param('id') id: string, @Body() dto: UpdateLessonDto, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    const data: any = { ...dto };
    if (dto.mediaAssetId) {
      const a = await this.prisma.mediaAsset.findUnique({ where: { id: dto.mediaAssetId } });
      if (!a) throw new BadRequestException('Không tìm thấy video');
      if (u.role === 'INSTRUCTOR' && a.createdById !== u.id) throw new ForbiddenException('Bạn chỉ gắn được video do mình tải lên');
      // Gắn video; khi worker chuyển mã xong mediaKey được điền (xem worker)
      data.mediaKey = a.status === 'READY' ? a.hlsKey : null;
      if (a.status === 'READY') data.durationSec = a.durationSec;
    }
    await this.prisma.lesson.update({ where: { id }, data });
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  @Post('lessons/:id/move')
  async move(@Param('id') id: string, @Body() dto: MoveDto, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    const sib = await this.prisma.lesson.findMany({ where: { sectionId: l.sectionId, deletedAt: null }, orderBy: { position: 'asc' } });
    const i = sib.findIndex((x) => x.id === id);
    const j = dto.dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= sib.length) return { ok: true };
    [sib[i], sib[j]] = [sib[j], sib[i]];
    await this.prisma.$transaction(sib.map((x, k) => this.prisma.lesson.update({ where: { id: x.id }, data: { position: k } })));
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  @Delete('lessons/:id')
  async deleteLesson(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    // Xóa mềm: giữ tiến độ của người đang học bài này (thiết kế, vấn đề 1)
    await this.prisma.lesson.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  @Put('lessons/:id/quiz')
  async saveQuiz(@Param('id') id: string, @Body() dto: QuizDto, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    if (l.kind !== 'QUIZ') throw new BadRequestException('Bài này không phải bài kiểm tra');
    for (const [i, q] of dto.questions.entries()) {
      const ids = new Set(q.options.map((o) => o.id));
      if (q.correct.some((c) => !ids.has(c))) throw new BadRequestException(`Câu ${i + 1}: đáp án không nằm trong các lựa chọn`);
      if (q.kind === 'SINGLE' && q.correct.length !== 1) throw new BadRequestException(`Câu ${i + 1}: câu một đáp án phải có đúng một đáp án`);
    }
    await this.prisma.$transaction(async (tx) => {
      const quiz = await tx.quiz.upsert({
        where: { lessonId: id }, update: { passPercent: dto.passPercent, timeLimitSec: dto.timeLimitSec, maxAttempts: dto.maxAttempts },
        create: { id: newId(), lessonId: id, passPercent: dto.passPercent, timeLimitSec: dto.timeLimitSec, maxAttempts: dto.maxAttempts },
      });
      await tx.question.deleteMany({ where: { quizId: quiz.id } });
      for (const [i, q] of dto.questions.entries()) {
        await tx.question.create({ data: { id: newId(), quizId: quiz.id, kind: q.kind, text: q.text, options: q.options as any, correct: q.correct, explanation: q.explanation ?? '', position: i } });
      }
      await tx.lesson.update({ where: { id }, data: { durationSec: dto.questions.length * 60 } });
    });
    await this.touch(l.section.courseId);
    return { ok: true };
  }
}
