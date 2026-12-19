import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import type { AuthUser } from '../../common/auth.js';

@Injectable()
export class CatalogService {
  constructor(private prisma: PrismaService, private enroll: EnrollmentService) {}

  /** Danh mục công khai: chỉ khóa Miễn phí và Trả phí đã xuất bản. Khóa Riêng tư không hiện. */
  async listPublic() {
    const courses = await this.prisma.course.findMany({
      where: { status: 'PUBLISHED', accessMode: { in: ['FREE', 'PAID'] } },
      include: { sections: { include: { lessons: { select: { durationSec: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    return courses.map((c) => this.summary(c));
  }

  private summary(c: any) {
    const lessons = c.sections?.flatMap((s: any) => s.lessons) ?? [];
    return {
      id: c.id, slug: c.slug, title: c.title, summary: c.summary, instructor: c.instructor, level: c.level,
      coverColor: c.coverColor, accessMode: c.accessMode, priceVnd: c.priceVnd, status: c.status,
      lessonCount: lessons.length,
      totalMinutes: Math.round(lessons.reduce((a: number, l: any) => a + l.durationSec, 0) / 60),
    };
  }

  async detail(slug: string, user?: AuthUser) {
    const c = await this.prisma.course.findUnique({
      where: { slug },
      include: {
        sections: {
          orderBy: { position: 'asc' },
          include: { lessons: { orderBy: { position: 'asc' }, select: { id: true, title: true, kind: true, durationSec: true, isPreview: true } } },
        },
      },
    });
    if (!c || c.status !== 'PUBLISHED') throw new NotFoundException('Không tìm thấy khóa học');
    const hasAccess = user ? await this.enroll.hasAccess(user.id, c.id) : false;
    // Khóa riêng tư: chỉ người đã có quyền mới xem được trang chi tiết
    if (c.accessMode === 'PRIVATE' && !hasAccess) throw new NotFoundException('Không tìm thấy khóa học');
    return { ...this.summary(c), description: c.description, sections: c.sections, hasAccess };
  }

  async enrollFree(slug: string, user: AuthUser) {
    const c = await this.prisma.course.findUnique({ where: { slug } });
    if (!c || c.status !== 'PUBLISHED') throw new NotFoundException('Không tìm thấy khóa học');
    if (c.accessMode !== 'FREE') throw new BadRequestException('Khóa học này không miễn phí');
    await this.enroll.grant({ userId: user.id, courseId: c.id, orgId: c.orgId, source: 'FREE', sourceRef: 'self' });
    return { ok: true };
  }
}
