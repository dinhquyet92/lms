import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser, Public, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { PrismaService } from '../../common/prisma.service.js';
import { CatalogService } from './catalog.service.js';

class UpdateCourseDto {
  @IsOptional() @IsIn(['FREE', 'PAID', 'PRIVATE']) accessMode?: 'FREE' | 'PAID' | 'PRIVATE';
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) priceVnd?: number;
  @IsOptional() @IsBoolean() published?: boolean;
}

@Controller()
export class CatalogController {
  constructor(private svc: CatalogService, private prisma: PrismaService, private audit: AuditService) {}

  @Public() @Get('courses')
  list() {
    return this.svc.listPublic();
  }

  @Public() @Get('courses/:slug')
  detail(@Param('slug') slug: string, @CurrentUser() user?: AuthUser) {
    return this.svc.detail(slug, user);
  }

  @Post('courses/:slug/enroll-free')
  enrollFree(@Param('slug') slug: string, @CurrentUser() user: AuthUser) {
    return this.svc.enrollFree(slug, user);
  }

  // ─── Back-office ───
  @Roles('INSTRUCTOR') @Get('admin/courses')
  async adminList() {
    const cs = await this.prisma.course.findMany({
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { enrollments: true } }, sections: { include: { _count: { select: { lessons: true } } } } },
    });
    return cs.map((c) => ({
      id: c.id, slug: c.slug, title: c.title, accessMode: c.accessMode, priceVnd: c.priceVnd, status: c.status,
      enrollments: c._count.enrollments, lessons: c.sections.reduce((a, s) => a + s._count.lessons, 0),
    }));
  }

  @Roles('INSTRUCTOR') @Patch('admin/courses/:id')
  async update(@Param('id') id: string, @Body() dto: UpdateCourseDto, @CurrentUser() user: AuthUser) {
    const data: any = {};
    if (dto.accessMode) data.accessMode = dto.accessMode;
    if (dto.priceVnd !== undefined) data.priceVnd = BigInt(dto.priceVnd);
    if (dto.published !== undefined) data.status = dto.published ? 'PUBLISHED' : 'DRAFT';
    const c = await this.prisma.course.update({ where: { id }, data });
    await this.audit.log(user, 'course.update', 'Course', id, dto);
    return { ok: true, id: c.id };
  }
}
