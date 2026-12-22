import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import type { AuthUser } from '../../common/auth.js';
import { publicOutline, type VContent } from './version.js';

export interface SearchParams { q?: string; category?: string; level?: string; price?: 'free' | 'paid'; sort?: 'popular' | 'newest' | 'price_asc' | 'price_desc' }

@Injectable()
export class CatalogService {
  constructor(private prisma: PrismaService, private enroll: EnrollmentService) {}

  private summary(c: any, stats: { learners: number }) {
    const v = c.versions?.find((x: any) => x.id === c.publishedVersionId);
    return {
      id: c.id, slug: c.slug, title: c.title, summary: c.summary, instructor: c.instructor, level: c.level, category: c.category,
      coverColor: c.coverColor, accessMode: c.accessMode, priceVnd: c.priceVnd,
      lessonCount: v?.lessonCount ?? 0, totalMinutes: Math.round((v?.totalSec ?? 0) / 60), learners: stats.learners, updatedAt: v?.publishedAt ?? c.updatedAt,
    };
  }

  /**
   * Danh mục công khai: chỉ khóa Miễn phí và Trả phí đã xuất bản.
   * Tìm kiếm khớp cả khi gõ không dấu nhờ unaccent + chỉ mục trigram.
   */
  async search(p: SearchParams) {
    let ids: string[] | null = null;
    const q = p.q?.trim();
    if (q) {
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Course"
        WHERE f_unaccent(lower(title || ' ' || summary || ' ' || instructor || ' ' || category)) LIKE '%' || f_unaccent(lower(${q})) || '%'
           OR word_similarity(f_unaccent(lower(${q})), f_unaccent(lower(title))) > 0.5
        ORDER BY word_similarity(f_unaccent(lower(${q})), f_unaccent(lower(title))) DESC`;
      ids = rows.map((r) => r.id);
    }
    const courses = await this.prisma.course.findMany({
      where: {
        status: 'PUBLISHED', accessMode: p.price === 'free' ? 'FREE' : p.price === 'paid' ? 'PAID' : { in: ['FREE', 'PAID'] },
        ...(ids ? { id: { in: ids } } : {}), ...(p.category ? { category: p.category } : {}), ...(p.level ? { level: p.level } : {}),
      },
      include: { versions: { select: { id: true, lessonCount: true, totalSec: true, publishedAt: true } }, _count: { select: { enrollments: true } } },
    });
    let out = courses.map((c) => this.summary(c, { learners: c._count.enrollments }));
    if (ids) out.sort((a, b) => ids!.indexOf(a.id) - ids!.indexOf(b.id));
    else if (p.sort === 'newest') out.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    else if (p.sort === 'price_asc') out.sort((a, b) => Number(a.priceVnd) - Number(b.priceVnd));
    else if (p.sort === 'price_desc') out.sort((a, b) => Number(b.priceVnd) - Number(a.priceVnd));
    else out.sort((a, b) => b.learners - a.learners);
    return out;
  }

  async facets() {
    const cs = await this.prisma.course.findMany({ where: { status: 'PUBLISHED', accessMode: { in: ['FREE', 'PAID'] } }, select: { category: true, level: true } });
    const count = (k: 'category' | 'level') => Object.entries(cs.reduce<Record<string, number>>((m, c) => ((m[c[k]] = (m[c[k]] ?? 0) + 1), m), {})).map(([name, n]) => ({ name, n }));
    return { categories: count('category'), levels: count('level') };
  }

  async detail(slug: string, user?: AuthUser) {
    const c = await this.prisma.course.findUnique({
      where: { slug },
      include: { versions: true, _count: { select: { enrollments: true } } },
    });
    if (!c || c.status !== 'PUBLISHED' || !c.publishedVersionId) throw new NotFoundException('Không tìm thấy khóa học');
    const hasAccess = user ? await this.enroll.hasAccess(user.id, c.id) : false;
    // Khóa riêng tư: chỉ người đã có quyền mới xem được trang chi tiết
    if (c.accessMode === 'PRIVATE' && !hasAccess) throw new NotFoundException('Không tìm thấy khóa học');
    const v = c.versions.find((x) => x.id === c.publishedVersionId)!;
    return {
      ...this.summary(c, { learners: c._count.enrollments }), description: c.description, outcomes: c.outcomes, requirements: c.requirements,
      version: v.number, sections: publicOutline(v.content as unknown as VContent), hasAccess,
      bundles: await this.bundlesFor(c.id),
    };
  }

  /** Combo đang bán có chứa khóa này (hiện trên trang khóa học) */
  private async bundlesFor(courseId: string) {
    const bs = await this.prisma.bundle.findMany({ where: { published: true, courses: { some: { courseId } } }, include: { courses: true } });
    const out = [];
    for (const b of bs) {
      const cs = await this.prisma.course.findMany({ where: { id: { in: b.courses.map((x) => x.courseId) } }, select: { title: true, priceVnd: true, status: true, accessMode: true } });
      if (cs.length < 2 || cs.some((c) => c.status !== 'PUBLISHED' || c.accessMode !== 'PAID')) continue;
      out.push({ slug: b.slug, title: b.title, priceVnd: b.priceVnd, listTotalVnd: cs.reduce((a, c) => a + c.priceVnd, 0n), courses: cs.map((c) => c.title) });
    }
    return out;
  }

  /** Phần của trang khóa học theo người xem (trang dựng sẵn không có phần này): đã có quyền học chưa, đã trong giỏ chưa. */
  async viewer(slug: string, user?: AuthUser) {
    const c = await this.prisma.course.findUnique({ where: { slug }, select: { id: true, status: true, accessMode: true } });
    if (!c || c.status !== 'PUBLISHED') throw new NotFoundException('Không tìm thấy khóa học');
    if (!user) return { loggedIn: false, hasAccess: false, inCart: false };
    const hasAccess = await this.enroll.hasAccess(user.id, c.id);
    const inCart = !!(await this.prisma.cartItem.findUnique({ where: { userId_courseId: { userId: user.id, courseId: c.id } } }));
    return { loggedIn: true, hasAccess, inCart };
  }

  async enrollFree(slug: string, user: AuthUser) {
    const c = await this.prisma.course.findUnique({ where: { slug } });
    if (!c || c.status !== 'PUBLISHED') throw new NotFoundException('Không tìm thấy khóa học');
    if (c.accessMode !== 'FREE') throw new BadRequestException('Khóa học này không miễn phí');
    await this.enroll.grant({ userId: user.id, courseId: c.id, orgId: c.orgId, source: 'FREE', sourceRef: 'self' });
    return { ok: true };
  }
}
