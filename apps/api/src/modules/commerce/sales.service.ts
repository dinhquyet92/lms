import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import type { AuthUser } from '../../common/auth.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';
import { CommerceService } from './commerce.service.js';
import { revalidateWeb } from '../../common/revalidate.js';

const MAX_CART = 20;
export const COUPON_CODE_RE = /^[A-Z0-9]{3,20}$/;

export interface CouponInput {
  code?: string;
  percentOff?: number;
  amountOffVnd?: number | null;
  minOrderVnd?: number;
  courseSlugs?: string[];
  maxRedemptions?: number | null;
  maxPerUser?: number;
  startsAt?: string | null;
  expiresAt?: string | null;
  active?: boolean;
  note?: string;
}
export interface BundleInput { slug?: string; title?: string; summary?: string; priceVnd?: number; courseSlugs?: string[]; published?: boolean }

/** Giỏ hàng, combo, quản lý mã giảm giá. Tính tiền dùng chung CommerceService.quote để giỏ, trang thanh toán và đơn luôn khớp. */
@Injectable()
export class SalesService {
  constructor(private prisma: PrismaService, private commerce: CommerceService, private enroll: EnrollmentService, private audit: AuditService) {}

  // ───── Giỏ hàng ─────

  async cart(user: AuthUser, couponCode?: string) {
    const items = await this.prisma.cartItem.findMany({ where: { userId: user.id }, orderBy: { addedAt: 'asc' } });
    const courses = await this.prisma.course.findMany({ where: { id: { in: items.map((i) => i.courseId) } } });
    const rows = [];
    for (const it of items) {
      const c = courses.find((x) => x.id === it.courseId);
      // Khóa đã có quyền học, đã ngừng bán: tự bỏ khỏi giỏ
      if (!c || c.status !== 'PUBLISHED' || c.accessMode !== 'PAID' || (await this.enroll.hasAccess(user.id, c.id))) {
        await this.prisma.cartItem.delete({ where: { userId_courseId: { userId: user.id, courseId: it.courseId } } });
        continue;
      }
      rows.push({ slug: c.slug, title: c.title, instructor: c.instructor, coverColor: c.coverColor, category: c.category, priceVnd: c.priceVnd });
    }
    if (!rows.length) return { items: [], subtotalVnd: 0n, discountVnd: 0n, totalVnd: 0n, coupon: null, bundles: [] };
    const q = await this.commerce.quote({ courseSlugs: rows.map((r) => r.slug) }, couponCode);
    return {
      items: rows.map((r, i) => ({ ...r, discountVnd: q.lines[i].discountVnd, netVnd: q.lines[i].netVnd })),
      subtotalVnd: q.subtotal, discountVnd: q.discount, totalVnd: q.total, coupon: q.coupon,
      // Combo rẻ hơn mua lẻ chứa đủ các khóa đang có trong giỏ: gợi ý cho khách
      bundles: await this.bundlesCovering(rows.map((r) => r.slug)),
    };
  }

  async addToCart(user: AuthUser, slug: string) {
    const c = await this.prisma.course.findUnique({ where: { slug } });
    if (!c || c.status !== 'PUBLISHED' || c.accessMode !== 'PAID') throw new BadRequestException('Khóa học này không bán lẻ');
    if (await this.enroll.hasAccess(user.id, c.id)) throw new ConflictException('Bạn đã có quyền học khóa này');
    const n = await this.prisma.cartItem.count({ where: { userId: user.id } });
    if (n >= MAX_CART) throw new BadRequestException(`Giỏ hàng tối đa ${MAX_CART} khóa`);
    await this.prisma.cartItem.upsert({ where: { userId_courseId: { userId: user.id, courseId: c.id } }, update: {}, create: { userId: user.id, courseId: c.id } });
    return { ok: true, count: await this.prisma.cartItem.count({ where: { userId: user.id } }) };
  }

  async removeFromCart(user: AuthUser, slug: string) {
    const c = await this.prisma.course.findUnique({ where: { slug }, select: { id: true } });
    if (c) await this.prisma.cartItem.deleteMany({ where: { userId: user.id, courseId: c.id } });
    return { ok: true, count: await this.prisma.cartItem.count({ where: { userId: user.id } }) };
  }

  cartCount(user: AuthUser) {
    return this.prisma.cartItem.count({ where: { userId: user.id } });
  }

  private async bundlesCovering(slugs: string[]) {
    const all = await this.publicBundles();
    return all.filter((b) => b.courses.some((c) => slugs.includes(c.slug))).map((b) => ({ slug: b.slug, title: b.title, priceVnd: b.priceVnd, listTotalVnd: b.listTotalVnd }));
  }

  // ───── Combo ─────

  async publicBundles() {
    const bs = await this.prisma.bundle.findMany({ where: { published: true }, orderBy: { createdAt: 'asc' }, include: { courses: { orderBy: { position: 'asc' } } } });
    const ids = [...new Set(bs.flatMap((b) => b.courses.map((c) => c.courseId)))];
    const cs = await this.prisma.course.findMany({ where: { id: { in: ids } } });
    return bs.map((b) => {
      const courses = b.courses.map((x) => cs.find((c) => c.id === x.courseId)).filter((c) => c && c.status === 'PUBLISHED' && c.accessMode === 'PAID') as typeof cs;
      return {
        slug: b.slug, title: b.title, summary: b.summary, priceVnd: b.priceVnd,
        listTotalVnd: courses.reduce((a, c) => a + c.priceVnd, 0n),
        onSale: courses.length === b.courses.length && courses.length >= 2,
        courses: courses.map((c) => ({ slug: c.slug, title: c.title, instructor: c.instructor, coverColor: c.coverColor, category: c.category, priceVnd: c.priceVnd, level: c.level })),
      };
    }).filter((b) => b.onSale);
  }

  async bundleDetail(slug: string, user?: AuthUser) {
    const b = (await this.publicBundles()).find((x) => x.slug === slug);
    if (!b) throw new NotFoundException('Không tìm thấy combo');
    const owned: string[] = [];
    if (user) {
      const cs = await this.prisma.course.findMany({ where: { slug: { in: b.courses.map((c) => c.slug) } }, select: { id: true, slug: true } });
      for (const c of cs) if (await this.enroll.hasAccess(user.id, c.id)) owned.push(c.slug);
    }
    return { ...b, owned };
  }

  sellableCourses() {
    return this.prisma.course.findMany({ where: { status: 'PUBLISHED', accessMode: 'PAID' }, select: { slug: true, title: true, accessMode: true, priceVnd: true }, orderBy: { title: 'asc' } });
  }

  async adminBundles() {
    const bs = await this.prisma.bundle.findMany({ orderBy: { createdAt: 'desc' }, include: { courses: { orderBy: { position: 'asc' } } } });
    const cs = await this.prisma.course.findMany({ where: { id: { in: bs.flatMap((b) => b.courses.map((c) => c.courseId)) } }, select: { id: true, slug: true, title: true, priceVnd: true, status: true, accessMode: true } });
    const sold = await this.prisma.order.groupBy({ by: ['bundleId'], where: { status: 'PAID', bundleId: { not: null } }, _count: true });
    return bs.map((b) => {
      const courses = b.courses.map((x) => cs.find((c) => c.id === x.courseId)!).filter(Boolean);
      return {
        id: b.id, slug: b.slug, title: b.title, summary: b.summary, priceVnd: b.priceVnd, published: b.published,
        listTotalVnd: courses.reduce((a, c) => a + c.priceVnd, 0n), sold: sold.find((s) => s.bundleId === b.id)?._count ?? 0,
        courses: courses.map((c) => ({ slug: c.slug, title: c.title, priceVnd: c.priceVnd, onSale: c.status === 'PUBLISHED' && c.accessMode === 'PAID' })),
      };
    });
  }

  private async bundleCourses(slugs: string[]) {
    const uniq = [...new Set(slugs)];
    if (uniq.length < 2) throw new BadRequestException('Combo cần ít nhất 2 khóa');
    if (uniq.length > 20) throw new BadRequestException('Combo tối đa 20 khóa');
    const cs = await this.prisma.course.findMany({ where: { slug: { in: uniq } } });
    if (cs.length !== uniq.length) throw new BadRequestException('Có khóa không tồn tại');
    const notPaid = cs.filter((c) => c.accessMode !== 'PAID');
    if (notPaid.length) throw new BadRequestException(`Chỉ ghép combo từ khóa bán lẻ: ${notPaid.map((c) => c.title).join(', ')}`);
    return uniq.map((s) => cs.find((c) => c.slug === s)!);
  }

  async createBundle(actor: AuthUser, i: BundleInput) {
    if (!i.slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(i.slug)) throw new BadRequestException('Đường dẫn combo chỉ gồm chữ thường không dấu, số và gạch nối');
    if (!i.title?.trim()) throw new BadRequestException('Thiếu tên combo');
    if (!i.priceVnd || i.priceVnd < 1000) throw new BadRequestException('Giá combo từ 1.000 đ');
    const courses = await this.bundleCourses(i.courseSlugs ?? []);
    const platform = await this.prisma.organization.findFirst({ where: { isPlatform: true }, select: { id: true } });
    const b = await this.prisma.bundle.create({ data: {
      id: newId(), orgId: platform?.id ?? courses[0].orgId, slug: i.slug, title: i.title.trim(), summary: (i.summary ?? '').trim(),
      priceVnd: BigInt(i.priceVnd), published: !!i.published,
      courses: { create: courses.map((c, k) => ({ courseId: c.id, position: k })) },
    } }).catch((e) => { if (e?.code === 'P2002') throw new ConflictException('Đường dẫn combo đã dùng'); throw e; });
    await this.audit.log(actor, 'bundle.create', 'Bundle', b.id, { slug: b.slug, priceVnd: String(b.priceVnd), published: b.published });
    revalidateWeb([`bundle:${b.slug}`, 'catalog', ...courses.map((c) => `course:${c.slug}`)]);
    return { id: b.id };
  }

  async updateBundle(actor: AuthUser, id: string, i: BundleInput) {
    const b = await this.prisma.bundle.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('Không tìm thấy combo');
    if (i.priceVnd !== undefined && i.priceVnd < 1000) throw new BadRequestException('Giá combo từ 1.000 đ');
    await this.prisma.$transaction(async (tx) => {
      if (i.courseSlugs) {
        const courses = await this.bundleCourses(i.courseSlugs);
        await tx.bundleCourse.deleteMany({ where: { bundleId: id } });
        await tx.bundleCourse.createMany({ data: courses.map((c, k) => ({ bundleId: id, courseId: c.id, position: k })) });
      }
      await tx.bundle.update({ where: { id }, data: {
        ...(i.title !== undefined ? { title: i.title.trim() } : {}), ...(i.summary !== undefined ? { summary: i.summary.trim() } : {}),
        ...(i.priceVnd !== undefined ? { priceVnd: BigInt(i.priceVnd) } : {}), ...(i.published !== undefined ? { published: i.published } : {}),
      } });
      await this.audit.log(actor, 'bundle.update', 'Bundle', id, { ...i }, tx);
    });
    const bc = await this.prisma.bundleCourse.findMany({ where: { bundleId: id } });
    const slugs = (await this.prisma.course.findMany({ where: { id: { in: bc.map((x) => x.courseId) } }, select: { slug: true } })).map((c) => `course:${c.slug}`);
    revalidateWeb([`bundle:${b.slug}`, 'catalog', ...slugs]);
    return { ok: true };
  }

  // ───── Mã giảm giá ─────

  async adminCoupons() {
    const cs = await this.prisma.coupon.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }] });
    const stats = await this.prisma.order.groupBy({ by: ['couponCode', 'status'], where: { couponCode: { in: cs.map((c) => c.code) } }, _count: true, _sum: { discountVnd: true } });
    const courses = await this.prisma.course.findMany({ where: { id: { in: [...new Set(cs.flatMap((c) => c.courseIds ?? []))] } }, select: { id: true, slug: true, title: true } });
    const now = new Date();
    return cs.map((c) => {
      const st = stats.filter((s) => s.couponCode === c.code);
      const paid = st.find((s) => s.status === 'PAID');
      return {
        id: c.id, code: c.code, percentOff: c.percentOff, amountOffVnd: c.amountOffVnd, minOrderVnd: c.minOrderVnd,
        courses: (c.courseIds ?? []).map((id) => courses.find((x) => x.id === id)).filter(Boolean),
        maxRedemptions: c.maxRedemptions, redeemedCount: c.redeemedCount, maxPerUser: c.maxPerUser,
        startsAt: c.startsAt, expiresAt: c.expiresAt, active: c.active, note: c.note, createdAt: c.createdAt,
        paidOrders: paid?._count ?? 0, pendingOrders: st.find((s) => s.status === 'PENDING')?._count ?? 0, discountGivenVnd: paid?._sum.discountVnd ?? 0n,
        state: !c.active ? 'off' : c.expiresAt && c.expiresAt < now ? 'expired' : c.startsAt && c.startsAt > now ? 'scheduled'
          : c.maxRedemptions != null && c.redeemedCount >= c.maxRedemptions ? 'used_up' : 'on',
      };
    });
  }

  private async couponData(i: CouponInput, current?: { percentOff: number; amountOffVnd: bigint | null }) {
    const pct = i.percentOff ?? current?.percentOff ?? 0;
    const amount = i.amountOffVnd !== undefined ? i.amountOffVnd : current?.amountOffVnd != null ? Number(current.amountOffVnd) : null;
    if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new BadRequestException('Phần trăm giảm từ 0 đến 100');
    if (amount != null && (!Number.isInteger(amount) || amount < 1000)) throw new BadRequestException('Số tiền giảm từ 1.000 đ');
    if ((pct > 0) === (amount != null && amount > 0)) throw new BadRequestException('Chọn một kiểu giảm: theo phần trăm hoặc số tiền cố định');
    const data: any = { percentOff: amount != null && amount > 0 ? 0 : pct, amountOffVnd: amount != null && amount > 0 ? BigInt(amount) : null };
    if (i.minOrderVnd !== undefined) { if (i.minOrderVnd < 0) throw new BadRequestException('Đơn tối thiểu không âm'); data.minOrderVnd = BigInt(i.minOrderVnd); }
    if (i.maxRedemptions !== undefined) { if (i.maxRedemptions !== null && i.maxRedemptions < 1) throw new BadRequestException('Tổng lượt từ 1'); data.maxRedemptions = i.maxRedemptions; }
    if (i.maxPerUser !== undefined) { if (i.maxPerUser < 1 || i.maxPerUser > 100) throw new BadRequestException('Lượt mỗi người từ 1 đến 100'); data.maxPerUser = i.maxPerUser; }
    const date = (v: string | null | undefined, name: string) => {
      if (v === undefined) return undefined;
      if (v === null || v === '') return null;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new BadRequestException(`${name} không hợp lệ`);
      return d;
    };
    const st = date(i.startsAt, 'Ngày bắt đầu'), ex = date(i.expiresAt, 'Ngày hết hạn');
    if (st !== undefined) data.startsAt = st;
    if (ex !== undefined) data.expiresAt = ex;
    if (st && ex && st >= ex) throw new BadRequestException('Ngày hết hạn phải sau ngày bắt đầu');
    if (i.active !== undefined) data.active = i.active;
    if (i.note !== undefined) data.note = i.note.trim().slice(0, 300);
    if (i.courseSlugs !== undefined) {
      const uniq = [...new Set(i.courseSlugs)];
      const cs = await this.prisma.course.findMany({ where: { slug: { in: uniq } }, select: { id: true } });
      if (cs.length !== uniq.length) throw new BadRequestException('Có khóa không tồn tại');
      data.courseIds = cs.map((c) => c.id);
    }
    return data;
  }

  async createCoupon(actor: AuthUser, i: CouponInput) {
    const code = (i.code ?? '').trim().toUpperCase();
    if (!COUPON_CODE_RE.test(code)) throw new BadRequestException('Mã gồm 3 đến 20 chữ in hoa không dấu hoặc số');
    const data = await this.couponData(i);
    const c = await this.prisma.coupon.create({ data: { id: newId(), code, ...data, createdById: actor.id } })
      .catch((e) => { if (e?.code === 'P2002') throw new ConflictException('Mã này đã có'); throw e; });
    await this.audit.log(actor, 'coupon.create', 'Coupon', c.id, { code, ...this.plain(data) });
    return { id: c.id };
  }

  async updateCoupon(actor: AuthUser, id: string, i: CouponInput) {
    const cur = await this.prisma.coupon.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy mã giảm giá');
    const data = await this.couponData(i, cur);
    if (data.maxRedemptions != null && data.maxRedemptions < cur.redeemedCount) throw new BadRequestException(`Mã đã dùng ${cur.redeemedCount} lượt, tổng lượt không nhỏ hơn số này`);
    await this.prisma.coupon.update({ where: { id }, data });
    await this.audit.log(actor, 'coupon.update', 'Coupon', id, { code: cur.code, ...this.plain(data) });
    return { ok: true };
  }

  private plain(d: object) {
    return JSON.parse(JSON.stringify(d, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
  }
}
