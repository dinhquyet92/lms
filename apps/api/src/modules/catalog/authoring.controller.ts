import { revalidateWeb } from '../../common/revalidate.js';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname } from 'node:path';
import { storage } from '../../adapters/storage.js';
import { renderBody, renderInline } from '../content/markdown.js';
import { toStatement } from '../../common/learning-record.js';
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
import { normalizeQuestion } from '../assessment/grade.js';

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
  @IsOptional() @IsBoolean() sequential?: boolean;
  /** Điểm tổng tối thiểu để được chứng chỉ; null để bỏ. */
  @IsOptional() @IsInt() @Min(0) @Max(100) minGradePercent?: number | null;
  /** Mã học phần ở thư viện số (UniLib) để nhận gợi ý tài liệu; null để bỏ. */
  @IsOptional() @IsString() @MaxLength(60) libraryCourseCode?: string | null;
}
class SectionDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  /** ISO 8601; null để bỏ */
  @IsOptional() @IsString() unlockAt?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(3650) unlockAfterDays?: number | null;
}
class TitleDto {
  @IsString() @MinLength(1) @MaxLength(200) title: string;
}
class NewLessonDto extends TitleDto {
  @IsIn(['VIDEO', 'TEXT', 'QUIZ', 'ASSIGNMENT', 'PACKAGE']) kind: 'VIDEO' | 'TEXT' | 'QUIZ' | 'ASSIGNMENT' | 'PACKAGE';
}
class UpdateLessonDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(50_000) body?: string;
  @IsOptional() @IsInt() @Min(0) @Max(86_400) durationSec?: number;
  @IsOptional() @IsBoolean() isPreview?: boolean;
  @IsOptional() @IsUUID() mediaAssetId?: string;
  @IsOptional() @IsIn(['PLAIN', 'MARKDOWN']) bodyFormat?: 'PLAIN' | 'MARKDOWN';
  /** Bài video: phần trăm thời lượng phải xem (0 = không yêu cầu). */
  @IsOptional() @IsInt() @Min(0) @Max(100) minWatchPercent?: number;
  /** Bài đọc: số giây tối thiểu kể từ khi mở bài (0 = không yêu cầu). */
  @IsOptional() @IsInt() @Min(0) @Max(3600) minReadSec?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) prerequisiteIds?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(100) gradeWeight?: number;
  @IsOptional() @IsBoolean() packageGraded?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100) packagePassPercent?: number;
}
class MoveToDto {
  @IsUUID() sectionId: string;
}
class PreviewDto {
  @IsString() @MaxLength(50_000) body: string;
}
class ResourceTitleDto {
  @IsOptional() @IsString() @MaxLength(200) title?: string;
}

/** Tài liệu đính kèm được nhận (luôn trả về dạng tải xuống, không hiển thị trong trình duyệt). */
export const RESOURCE_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet', '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.txt': 'text/plain', '.csv': 'text/csv', '.zip': 'application/zip', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
};
const MAX_RESOURCE_BYTES = 100 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Nhận diện ảnh theo mấy byte đầu, không tin phần mở rộng hay Content-Type do trình duyệt gửi. */
function sniffImage(h: Buffer): string | null {
  if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return 'image/jpeg';
  if (h.subarray(0, 6).toString('ascii') === 'GIF87a' || h.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (h.subarray(0, 4).toString('ascii') === 'RIFF' && h.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}
type Upload = { path: string; originalname: string; size: number } | undefined;
/** Multer giải mã tên file theo latin1: đổi lại sang UTF-8 để giữ dấu tiếng Việt. */
const fixName = (n: string) => { try { const u = Buffer.from(n, 'latin1').toString('utf8'); return u.includes('\uFFFD') ? n : u; } catch { return n; } };
class MoveDto {
  @IsIn(['up', 'down']) dir: 'up' | 'down';
}
class DrawRuleDto {
  @IsOptional() @IsString() @MaxLength(40) tag?: string;
  @IsOptional() @IsInt() @Min(1) @Max(3) difficulty?: number;
  @IsInt() @Min(1) @Max(100) count: number;
}
class QuizDto {
  @IsInt() @Min(0) @Max(100) passPercent: number;
  @IsInt() @Min(60) @Max(14_400) timeLimitSec: number;
  @IsInt() @Min(1) @Max(20) maxAttempts: number;
  @IsOptional() @IsBoolean() shuffleQuestions?: boolean;
  @IsOptional() @IsBoolean() shuffleOptions?: boolean;
  @IsOptional() @IsBoolean() partialCredit?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => DrawRuleDto) drawRules?: DrawRuleDto[];
  /** Kiểm tra theo từng loại câu bằng normalizeQuestion */
  @IsArray() @ArrayMaxSize(200) questions: any[];
}

export const slugify = (s: string) =>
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
        sections: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { lessons: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { resources: { where: { deletedAt: null }, orderBy: { position: 'asc' } }, libraryRefs: { where: { deletedAt: null }, orderBy: { position: 'asc' } }, quiz: { include: { questions: { orderBy: { position: 'asc' } } } }, assignment: true } } } },
        versions: { orderBy: { number: 'desc' }, select: { id: true, number: true, lessonCount: true, totalSec: true, publishedAt: true } },
        _count: { select: { enrollments: true } },
      },
    });
    if (!c) throw new NotFoundException('Không tìm thấy khóa học');
    const assetIds = c.sections.flatMap((s) => s.lessons.map((l) => l.mediaAssetId)).filter(Boolean) as string[];
    const assets = await this.prisma.mediaAsset.findMany({ where: { id: { in: assetIds } }, omit: { encKey: true }, include: { captions: { select: { id: true, lang: true, label: true } } } });
    const pkgs = await this.prisma.contentPackage.findMany({ where: { id: { in: c.sections.flatMap((s) => s.lessons.map((l) => l.packageId)).filter(Boolean) as string[] } } });
    const owner = c.ownerId ? await this.prisma.user.findUnique({ where: { id: c.ownerId }, select: { id: true, fullName: true, email: true } }) : null;
    return {
      ...c, enrollments: c._count.enrollments, owner,
      sections: c.sections.map((s) => ({
        ...s, lessons: s.lessons.map((l) => ({
          ...l, media: assets.find((a) => a.id === l.mediaAssetId) ?? null,
          package: l.packageId ? (() => { const p = pkgs.find((x) => x.id === l.packageId); return p ? { id: p.id, standard: p.standard, title: p.title, filename: p.filename, fileCount: p.fileCount, sizeBytes: Number(p.sizeBytes), createdAt: p.createdAt } : null; })() : null,
          resources: l.resources.map((r) => ({ id: r.id, title: r.title, filename: r.filename, mime: r.mime, sizeBytes: Number(r.sizeBytes) })),
        })),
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
    const c = await this.prisma.course.update({ where: { id }, data });
    await this.audit.log(u, 'course.update', 'Course', id, dto);
    revalidateWeb([`course:${c.slug}`, 'catalog']);
    return { ok: true };
  }

  @Post('courses/:id/publish')
  async publish(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const v = await this.prisma.$transaction((tx) => publishCourse(tx, id, u.id));
    await this.audit.log(u, 'course.publish', 'Course', id, { version: v.number });
    const pc = await this.prisma.course.findUnique({ where: { id }, select: { slug: true } });
    if (pc) revalidateWeb([`course:${pc.slug}`, 'catalog']);
    return { ok: true, version: v.number, warnings: v.warnings };
  }

  @Post('courses/:id/unpublish')
  async unpublish(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const c = await this.prisma.course.update({ where: { id }, data: { status: 'DRAFT' } });
    await this.audit.log(u, 'course.unpublish', 'Course', id);
    revalidateWeb([`course:${c.slug}`, 'catalog']);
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
  async renameSection(@Param('id') id: string, @Body() dto: SectionDto, @CurrentUser() u: AuthUser) {
    await this.courseOfSection(id, u);
    const data: any = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.unlockAt !== undefined) {
      const d = dto.unlockAt ? new Date(dto.unlockAt) : null;
      if (d && Number.isNaN(d.getTime())) throw new BadRequestException('Ngày mở chương không hợp lệ');
      data.unlockAt = d;
    }
    if (dto.unlockAfterDays !== undefined) data.unlockAfterDays = dto.unlockAfterDays || null;
    const s = await this.prisma.section.update({ where: { id }, data });
    await this.touch(s.courseId);
    return { ok: true };
  }

  /** Đổi thứ tự chương (dùng được bằng bàn phím, không cần kéo thả). */
  @Post('sections/:id/move')
  async moveSection(@Param('id') id: string, @Body() dto: MoveDto, @CurrentUser() u: AuthUser) {
    const s = await this.courseOfSection(id, u);
    const sib = await this.prisma.section.findMany({ where: { courseId: s.courseId, deletedAt: null }, orderBy: { position: 'asc' } });
    const i = sib.findIndex((x) => x.id === id);
    const j = dto.dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= sib.length) return { ok: true };
    [sib[i], sib[j]] = [sib[j], sib[i]];
    await this.prisma.$transaction(sib.map((x, k) => this.prisma.section.update({ where: { id: x.id }, data: { position: k } })));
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
        id: newId(), sectionId: id, title: dto.title, kind: dto.kind, position: n, bodyFormat: 'MARKDOWN',
        ...(dto.kind === 'QUIZ' ? { quiz: { create: { id: newId() } } } : {}),
        ...(dto.kind === 'ASSIGNMENT' ? { assignment: { create: {
          allowedExt: ['pdf', 'docx', 'xlsx', 'pptx', 'zip', 'png', 'jpg', 'txt'],
          rubric: [{ id: newId().slice(0, 8), title: 'Đáp ứng yêu cầu của đề', description: '', maxPoints: 10 }],
        } } } : {}),
      },
    });
    await this.touch(s.courseId);
    return { id: l.id };
  }

  @Patch('lessons/:id')
  async updateLesson(@Param('id') id: string, @Body() dto: UpdateLessonDto, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    const data: any = { ...dto };
    if (dto.prerequisiteIds) {
      const ok = await this.prisma.lesson.count({ where: { id: { in: dto.prerequisiteIds }, section: { courseId: l.section.courseId }, deletedAt: null } });
      if (ok !== dto.prerequisiteIds.length || dto.prerequisiteIds.includes(id)) throw new BadRequestException('Bài tiên quyết phải là bài khác trong cùng khóa');
      data.prerequisiteIds = [...new Set(dto.prerequisiteIds)];
    }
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

  /** Chuyển bài sang chương khác của cùng khóa (xếp cuối chương đó). Mã bài giữ nguyên nên tiến độ không mất. */
  @Post('lessons/:id/move-to')
  async moveTo(@Param('id') id: string, @Body() dto: MoveToDto, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    const target = await this.courseOfSection(dto.sectionId, u);
    if (target.courseId !== l.section.courseId) throw new BadRequestException('Chỉ chuyển được sang chương của cùng khóa học');
    if (target.id === l.sectionId) return { ok: true };
    const last = await this.prisma.lesson.findFirst({ where: { sectionId: target.id, deletedAt: null }, orderBy: { position: 'desc' } });
    await this.prisma.$transaction(async (tx) => {
      await tx.lesson.update({ where: { id }, data: { sectionId: target.id, position: (last?.position ?? -1) + 1 } });
      const rest = await tx.lesson.findMany({ where: { sectionId: l.sectionId, deletedAt: null }, orderBy: { position: 'asc' } });
      for (const [k, x] of rest.entries()) await tx.lesson.update({ where: { id: x.id }, data: { position: k } });
    });
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  // ─── Tài liệu đính kèm ───

  @Post('lessons/:id/resources')
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: MAX_RESOURCE_BYTES } }))
  async addResource(@Param('id') id: string, @UploadedFile() file: Upload, @Body() dto: ResourceTitleDto, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn file');
    try {
      const l = await this.lessonWithCourse(id, u);
      if (l.kind === 'QUIZ') throw new BadRequestException('Bài kiểm tra không đính kèm tài liệu');
      const name = fixName(file.originalname).slice(0, 200);
      const ext = extname(name).toLowerCase();
      const mime = RESOURCE_TYPES[ext];
      if (!mime) throw new BadRequestException('Chỉ nhận PDF, Word, Excel, PowerPoint, OpenDocument, TXT, CSV, ZIP, PNG, JPG');
      if (!file.size) throw new BadRequestException('File rỗng');
      const rid = newId();
      const key = `resources/${rid}${ext}`;
      await storage().put(key, createReadStream(file.path), mime);
      const last = await this.prisma.lessonResource.findFirst({ where: { lessonId: id }, orderBy: { position: 'desc' } });
      const r = await this.prisma.lessonResource.create({
        data: { id: rid, lessonId: id, title: (dto.title?.trim() || name.replace(/\.[^.]+$/, '')).slice(0, 200), filename: name, mime, sizeBytes: BigInt(file.size), storageKey: key, position: (last?.position ?? -1) + 1, createdById: u.id },
      });
      await this.touch(l.section.courseId);
      await this.audit.log(u, 'lesson.resource.add', 'Lesson', id, { filename: name });
      return { id: r.id, title: r.title, filename: r.filename, sizeBytes: Number(r.sizeBytes) };
    } finally {
      await rm(file.path, { force: true });
    }
  }

  /** Xóa mềm: phiên bản đang bán vẫn tải được cho đến khi xuất bản lại. */
  @Delete('resources/:id')
  async deleteResource(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.lessonResource.findUnique({ where: { id } });
    if (!r || r.deletedAt) throw new NotFoundException('Không tìm thấy tài liệu');
    const l = await this.lessonWithCourse(r.lessonId, u);
    await this.prisma.lessonResource.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  // ─── Bài đọc Markdown: xem trước và ảnh chèn ───

  /** Xem trước dùng đúng bộ chuyển và bộ lọc mà người học sẽ thấy. */
  @Post('markdown/preview')
  preview(@Body() dto: PreviewDto) {
    return { html: renderBody(dto.body, 'MARKDOWN') };
  }

  /** Xem trước chữ có công thức của câu hỏi, đáp án, giải thích: cùng bộ dựng với trang làm bài. `html` null là không có công thức. */
  @Post('markdown/preview-inline')
  previewInline(@Body() dto: PreviewDto) {
    return { html: renderInline(dto.body) };
  }

  @Post('content-images')
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: MAX_IMAGE_BYTES } }))
  async addImage(@UploadedFile() file: Upload, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn ảnh');
    try {
      const fh = await open(file.path, 'r');
      const head = Buffer.alloc(12);
      await fh.read(head, 0, 12, 0);
      await fh.close();
      const mime = sniffImage(head);
      if (!mime) throw new BadRequestException('Chỉ nhận ảnh PNG, JPG, GIF, WebP');
      const id = newId();
      const key = `content-images/${id}`;
      await storage().put(key, createReadStream(file.path), mime);
      await this.prisma.contentImage.create({ data: { id, storageKey: key, mime, sizeBytes: file.size, createdById: u.id } });
      return { id, url: `/api/content-images/${id}`, markdown: `![${fixName(file.originalname).replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '')}](/api/content-images/${id})` };
    } finally {
      await rm(file.path, { force: true });
    }
  }

  // ─── Nhật ký học tập (xAPI) của khóa ───

  @Get('courses/:id/learning-records')
  async records(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    const evs = await this.prisma.learningEvent.findMany({ where: { courseId: id }, orderBy: { createdAt: 'desc' }, take: 500 });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(evs.map((e) => e.userId))] } }, select: { id: true, fullName: true, deletedAt: true } });
    const name = (uid: string) => { const x = users.find((y) => y.id === uid); return x && !x.deletedAt ? x.fullName : null; };
    return evs.map((e) => toStatement(e, name(e.userId)));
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
    const qs = dto.questions.map((q, i) => { const r = normalizeQuestion(q); if ('error' in r) throw new BadRequestException(`Câu ${i + 1}: ${r.error}`); return r.q; });
    await this.prisma.$transaction(async (tx) => {
      const settings = {
        passPercent: dto.passPercent, timeLimitSec: dto.timeLimitSec, maxAttempts: dto.maxAttempts,
        shuffleQuestions: !!dto.shuffleQuestions, shuffleOptions: !!dto.shuffleOptions, partialCredit: !!dto.partialCredit,
        drawRules: (dto.drawRules ?? []).map((r) => ({ ...(r.tag ? { tag: r.tag } : {}), ...(r.difficulty ? { difficulty: r.difficulty } : {}), count: r.count })) as any,
      };
      const quiz = await tx.quiz.upsert({ where: { lessonId: id }, update: settings, create: { id: newId(), lessonId: id, ...settings } });
      // Giữ nguyên mã câu đã có (để thống kê từng câu qua các lượt làm); câu bị bỏ thì xóa
      const existing = new Set((await tx.question.findMany({ where: { quizId: quiz.id }, select: { id: true } })).map((x) => x.id));
      const keep = new Set<string>();
      for (const [i, q] of qs.entries()) {
        const data = { kind: q.kind, text: q.text, options: q.options as any, correct: q.correct, data: (q.data ?? {}) as any, explanation: q.explanation, points: q.points ?? 1, tags: q.tags ?? [], difficulty: q.difficulty ?? 2, position: i };
        if (q.id && existing.has(q.id)) { await tx.question.update({ where: { id: q.id }, data }); keep.add(q.id); }
        else keep.add((await tx.question.create({ data: { id: newId(), quizId: quiz.id, ...data } })).id);
      }
      await tx.question.deleteMany({ where: { quizId: quiz.id, id: { notIn: [...keep] } } });
      const drawn = settings.drawRules.reduce((a: number, r: any) => a + r.count, 0);
      await tx.lesson.update({ where: { id }, data: { durationSec: (qs.length + drawn) * 60 } });
    });
    await this.touch(l.section.courseId);
    return { ok: true };
  }

}
