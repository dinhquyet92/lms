import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuditService } from '../../common/audit.service.js';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth.js';
import { courseForEdit } from '../../common/ownership.js';
import { PrismaService } from '../../common/prisma.service.js';
import { LibraryService } from './library.service.js';

class AttachDto {
  /** UUID của tài liệu DSpace 7+, hoặc định danh OAI ở chế độ oai */
  @IsString() @MinLength(1) @MaxLength(300) itemId: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsBoolean() required?: boolean;
}
class RefDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsBoolean() required?: boolean;
}
class MoveDto {
  @IsIn(['up', 'down']) dir: 'up' | 'down';
}

/**
 * Thư viện số (DSpace) trong back-office: giảng viên tìm tài liệu trên thư viện và gắn vào bài.
 * Thay đổi vào bản nháp; học viên thấy khi xuất bản lại.
 */
@Roles('INSTRUCTOR')
@Controller('admin')
export class LibraryController {
  constructor(private prisma: PrismaService, private audit: AuditService, private lib: LibraryService) {}

  private async lessonWithCourse(lessonId: string, u: AuthUser) {
    const l = await this.prisma.lesson.findUnique({ where: { id: lessonId }, include: { section: true } });
    if (!l || l.deletedAt || l.section.deletedAt) throw new NotFoundException('Không tìm thấy bài học');
    await courseForEdit(this.prisma, u, l.section.courseId);
    return l;
  }
  private async refForEdit(id: string, u: AuthUser) {
    const r = await this.prisma.libraryRef.findUnique({ where: { id } });
    if (!r || r.deletedAt) throw new NotFoundException('Không tìm thấy tài liệu thư viện');
    const l = await this.lessonWithCourse(r.lessonId, u);
    return { r, l };
  }
  private touch(courseId: string) {
    return this.prisma.course.update({ where: { id: courseId }, data: { hasDraftChanges: true } });
  }

  @Get('library/status')
  status() {
    return this.lib.status();
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('library/search')
  search(@Query('q') q = '', @Query('page') page = '0', @Query('files') files = '') {
    const p = Math.min(99, Math.max(0, Number.parseInt(page, 10) || 0));
    return this.lib.search(String(q).slice(0, 200), p, files === '1');
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('library/item')
  item(@Query('id') id = '') {
    if (!id || id.length > 300) throw new BadRequestException('Thiếu mã tài liệu');
    return this.lib.detail(id);
  }

  /** Gắn tài liệu vào bài: máy chủ đọc lại thông tin từ thư viện, không dùng thông tin trình duyệt gửi. */
  @Post('lessons/:id/library')
  async attach(@Param('id') id: string, @Body() dto: AttachDto, @CurrentUser() u: AuthUser) {
    const l = await this.lessonWithCourse(id, u);
    const r = await this.lib.attach(id, dto.itemId.trim(), (dto.note ?? '').trim(), !!dto.required, u.id);
    await this.touch(l.section.courseId);
    await this.audit.log(u, 'lesson.library.add', 'Lesson', id, { itemId: r.itemId, handle: r.handle, title: r.title });
    return r;
  }

  @Patch('library-refs/:id')
  async update(@Param('id') id: string, @Body() dto: RefDto, @CurrentUser() u: AuthUser) {
    const { l } = await this.refForEdit(id, u);
    const r = await this.prisma.libraryRef.update({ where: { id }, data: { ...(dto.note !== undefined ? { note: dto.note.trim() } : {}), ...(dto.required !== undefined ? { required: dto.required } : {}) } });
    await this.touch(l.section.courseId);
    return r;
  }

  @Post('library-refs/:id/move')
  async move(@Param('id') id: string, @Body() dto: MoveDto, @CurrentUser() u: AuthUser) {
    const { r, l } = await this.refForEdit(id, u);
    const list = await this.prisma.libraryRef.findMany({ where: { lessonId: r.lessonId, deletedAt: null }, orderBy: { position: 'asc' } });
    const i = list.findIndex((x) => x.id === id);
    const j = dto.dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return { ok: true };
    [list[i], list[j]] = [list[j], list[i]];
    await this.prisma.$transaction(list.map((x, k) => this.prisma.libraryRef.update({ where: { id: x.id }, data: { position: k } })));
    await this.touch(l.section.courseId);
    return { ok: true };
  }

  /** Xóa mềm: học viên đang học phiên bản đã xuất bản vẫn thấy cho đến khi xuất bản lại. */
  @Delete('library-refs/:id')
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const { r, l } = await this.refForEdit(id, u);
    await this.prisma.libraryRef.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.touch(l.section.courseId);
    await this.audit.log(u, 'lesson.library.remove', 'Lesson', r.lessonId, { itemId: r.itemId, title: r.title });
    return { ok: true };
  }

  /** Đọc lại thông tin và quyền tải mọi tài liệu thư viện của khóa (không cần xuất bản lại). */
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('courses/:id/library/refresh')
  async refresh(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    return this.lib.refreshCourse(id);
  }

  /** Chỉ quản trị: thu thập OAI-PMH ngay (chế độ oai). full=1 thu lại từ đầu. */
  @Roles()
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  @Post('library/harvest')
  async harvest(@Query('full') full = '', @CurrentUser() u: AuthUser) {
    const r = await this.lib.harvest({ full: full === '1' });
    await this.audit.log(u, 'library.harvest', 'Library', 'dspace', r);
    return r;
  }
}
