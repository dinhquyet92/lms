import { SETUP_TOKEN_TTL_MS } from '../identity/identity.service.js';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { assertXlsxSafe } from '../../common/zip-limits.js';
import ExcelJS from 'exceljs';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { OutboxService } from '../../common/outbox.service.js';
import { AuditService } from '../../common/audit.service.js';
import { newActivationCode, newId, normalizeCode, randomToken, sha256 } from '../../common/ids.js';
import type { AuthUser } from '../../common/auth.js';
import { EnrollmentService } from '../enrollment/enrollment.service.js';

const web = () => process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface CreateProjectInput {
  /** Đơn vị đã có trong hệ thống */
  orgId?: string;
  /** Tạo đơn vị mới với tên này */
  orgName?: string;
  name: string;
  contractNo: string;
  seats: number;
  startsAt: string;
  endsAt: string;
  courseIds: string[];
  note?: string;
}

@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService, private outbox: OutboxService, private audit: AuditService,
    private enroll: EnrollmentService,
  ) {}

  /** Đơn vị chỉ xem được dự án của mình; quản trị xem tất cả. */
  async assertCanView(user: AuthUser, projectId: string) {
    const p = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!p) throw new NotFoundException('Không tìm thấy dự án');
    if (user.role === 'ADMIN') return p;
    if (user.role === 'ORG_MANAGER' && user.orgId === p.orgId) return p;
    throw new ForbiddenException('Bạn không xem được dự án này');
  }

  async list(user: AuthUser) {
    const where = user.role === 'ADMIN' ? {} : { orgId: user.orgId ?? '00000000-0000-0000-0000-000000000000' };
    const ps = await this.prisma.project.findMany({
      where, orderBy: { createdAt: 'desc' },
      include: { org: true, courses: { include: { course: { select: { title: true } } } }, _count: { select: { members: { where: { activatedAt: { not: null } } } } } },
    });
    return ps.map((p) => ({
      id: p.id, name: p.name, org: p.org.name, contractNo: p.contractNo, seats: p.seats, used: p._count.members,
      startsAt: p.startsAt, endsAt: p.endsAt, status: p.status, contractPaid: p.contractPaid,
      courses: p.courses.map((c) => c.course.title),
    }));
  }

  organizations() {
    return this.prisma.organization.findMany({ where: { isPlatform: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { projects: true } } } });
  }

  async create(actor: AuthUser, i: CreateProjectInput) {
    if (!i.courseIds.length) throw new BadRequestException('Chọn ít nhất một khóa học');
    const startsAt = new Date(i.startsAt);
    const endsAt = new Date(i.endsAt);
    if (!(endsAt > startsAt)) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    return this.prisma.$transaction(async (tx) => {
      // Chọn đơn vị có sẵn theo mã, hoặc tạo đơn vị mới. Không gộp theo tên: hai khách trùng tên sẽ thấy người học của nhau.
      let org;
      if (i.orgId) {
        org = await tx.organization.findUnique({ where: { id: i.orgId } });
        if (!org || org.isPlatform) throw new BadRequestException('Không tìm thấy đơn vị khách hàng');
      } else {
        const name = (i.orgName ?? '').trim();
        if (name.length < 2) throw new BadRequestException('Chọn đơn vị có sẵn hoặc nhập tên đơn vị mới');
        const same = await tx.organization.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
        if (same) throw new ConflictException(`Đã có đơn vị "${same.name}". Chọn đơn vị đó trong danh sách nếu là cùng một khách hàng, hoặc đặt tên khác.`);
        org = await tx.organization.create({ data: { id: newId(), name } });
      }
      const p = await tx.project.create({
        data: {
          id: newId(), orgId: org.id, name: i.name, contractNo: i.contractNo, seats: i.seats, startsAt, endsAt, note: i.note ?? '',
          courses: { create: i.courseIds.map((courseId) => ({ courseId })) },
        },
      });
      await this.audit.log(actor, 'project.create', 'Project', p.id, { ...i }, tx);
      return { id: p.id };
    });
  }

  async detail(user: AuthUser, id: string) {
    await this.assertCanView(user, id);
    const p = await this.prisma.project.findUniqueOrThrow({
      where: { id },
      include: {
        org: true,
        courses: { include: { course: { select: { id: true, title: true, accessMode: true } } } },
        members: { orderBy: { createdAt: 'asc' } },
        codes: { orderBy: { createdAt: 'asc' }, select: { id: true, hint: true, usedAt: true, usedById: true, createdAt: true } },
      },
    });
    // Suất tính theo số người đã từng kích hoạt: xóa người không trả lại suất, để một suất không phục vụ nhiều người lần lượt
    const used = p.members.filter((m) => m.activatedAt).length;
    return {
      id: p.id, name: p.name, org: p.org.name, contractNo: p.contractNo, seats: p.seats, used,
      startsAt: p.startsAt, endsAt: p.endsAt, status: p.status, contractPaid: p.contractPaid, note: p.note,
      courses: p.courses.map((c) => c.course),
      members: p.members.map((m) => ({ id: m.id, email: m.email, fullName: m.fullName, status: m.status, joinedVia: m.joinedVia, activatedAt: m.activatedAt })),
      codes: { total: p.codes.length, used: p.codes.filter((c) => c.usedAt).length, list: p.codes },
    };
  }

  async setContractPaid(actor: AuthUser, id: string, paid: boolean) {
    await this.prisma.project.update({ where: { id }, data: { contractPaid: paid } });
    await this.audit.log(actor, 'project.contract_paid', 'Project', id, { paid });
    return { ok: true };
  }

  private async lockProject(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.project.findUnique({ where: { id }, include: { courses: true } });
    if (!p) throw new NotFoundException('Không tìm thấy dự án');
    const now = new Date();
    if (p.status !== 'ACTIVE' || now > p.endsAt) throw new BadRequestException('Dự án đã hết hạn');
    const used = await tx.projectMember.count({ where: { projectId: id, activatedAt: { not: null } } });
    return { p, seatsLeft: p.seats - used };
  }

  private async grantProject(tx: Tx, p: { id: string; orgId: string; endsAt: Date; courses: { courseId: string }[] }, userId: string, source: 'PROJECT' | 'ACTIVATION_CODE') {
    for (const c of p.courses) {
      await this.enroll.grant({ userId, courseId: c.courseId, orgId: p.orgId, source, sourceRef: p.id, expiresAt: p.endsAt }, tx);
    }
  }

  /** Nhập file Excel: cột A = Email, cột B = Họ tên (dòng 1 là tiêu đề). */
  async importExcel(actor: AuthUser, projectId: string, buf: Buffer) {
    const wb = new ExcelJS.Workbook();
    try {
      await assertXlsxSafe(buf);
      await wb.xlsx.load(buf as any);
    } catch {
      throw new BadRequestException('Không đọc được file. Hãy dùng file .xlsx theo mẫu.');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BadRequestException('File không có trang tính nào');
    const rows: { row: number; email: string; fullName: string }[] = [];
    ws.eachRow((r, n) => {
      if (n === 1) return;
      const cell = (i: number) => {
        const v = r.getCell(i).value as any;
        return String(v?.text ?? v?.result ?? v ?? '').trim();
      };
      const email = cell(1).toLowerCase();
      if (email) rows.push({ row: n, email, fullName: cell(2) });
    });
    if (rows.length > 2000) throw new BadRequestException('Mỗi lần nhập tối đa 2.000 dòng');

    const result = { added: 0, alreadyMember: 0, newAccounts: 0, errors: [] as { row: number; email: string; reason: string }[], seatsLeft: 0 };
    await this.prisma.$transaction(async (tx) => {
      const { p, seatsLeft } = await this.lockProject(tx, projectId);
      let left = seatsLeft;
      for (const r of rows) {
        if (!EMAIL_RE.test(r.email)) { result.errors.push({ row: r.row, email: r.email, reason: 'Email không hợp lệ' }); continue; }
        const existing = await tx.projectMember.findUnique({ where: { projectId_email: { projectId, email: r.email } } });
        if (existing?.status === 'ACTIVE') { result.alreadyMember++; continue; }
        // Người đã từng kích hoạt (bị xóa rồi thêm lại) dùng lại suất cũ của mình
        const reuse = !!existing?.activatedAt;
        if (!reuse && left <= 0) { result.errors.push({ row: r.row, email: r.email, reason: 'Hết suất của dự án' }); continue; }

        let user = await tx.user.findUnique({ where: { email: r.email } });
        // Tài khoản nhân viên và tài khoản thuộc đơn vị khác không được ghi danh qua file của một khách hàng
        if (user && user.role !== 'LEARNER') { result.errors.push({ row: r.row, email: r.email, reason: 'Tài khoản nhân viên, không ghi danh qua file' }); continue; }
        if (user && user.orgId && user.orgId !== p.orgId) { result.errors.push({ row: r.row, email: r.email, reason: 'Tài khoản thuộc đơn vị khác' }); continue; }
        let setupToken: string | null = null;
        if (!user) {
          setupToken = randomToken();
          user = await tx.user.create({ data: { id: newId(), email: r.email, fullName: r.fullName || r.email, orgId: p.orgId, setupTokenHash: sha256(setupToken), setupTokenExpiresAt: new Date(Date.now() + SETUP_TOKEN_TTL_MS) } });
          result.newAccounts++;
        } else if (!user.emailVerifiedAt && user.passwordHash && !user.deletedAt) {
          // Tài khoản tự đăng ký nhưng chưa xác minh email: có thể do người khác đăng ký trước bằng email nhân viên.
          // Lấy lại cho chủ hộp thư: bỏ mật khẩu, đăng xuất mọi thiết bị, gửi liên kết đặt mật khẩu vào chính email đó.
          setupToken = randomToken();
          user = await tx.user.update({ where: { id: user.id }, data: { passwordHash: null, emailVerifyTokenHash: null, setupTokenHash: sha256(setupToken), setupTokenExpiresAt: new Date(Date.now() + SETUP_TOKEN_TTL_MS) } });
          await tx.session.deleteMany({ where: { userId: user.id } });
          await this.audit.log(actor, 'user.reclaim_unverified', 'User', user.id, { projectId }, tx);
        }
        await tx.projectMember.upsert({
          where: { projectId_email: { projectId, email: r.email } },
          update: { status: 'ACTIVE', userId: user.id, activatedAt: new Date(), joinedVia: 'excel' },
          create: { id: newId(), projectId, email: r.email, fullName: r.fullName, userId: user.id, status: 'ACTIVE', joinedVia: 'excel', activatedAt: new Date() },
        });
        await this.grantProject(tx, p, user.id, 'PROJECT');
        if (!reuse) left--;
        result.added++;
        await this.outbox.add(tx, {
          type: 'EmailRequested',
          payload: {
            to: r.email,
            subject: `Bạn được cấp quyền học: ${p.name}`,
            body: setupToken
              ? `Xin chào ${r.fullName || r.email},\n\nĐơn vị của bạn đã cấp quyền học trong dự án "${p.name}" đến ngày ${p.endsAt.toLocaleDateString('vi-VN')}.\nĐặt mật khẩu để bắt đầu (liên kết dùng được trong 7 ngày): ${web()}/setup/${setupToken}`
              : `Xin chào ${r.fullName || r.email},\n\nTài khoản của bạn vừa được thêm vào dự án "${p.name}". Đăng nhập tại ${web()}/me để vào học.`,
          },
        });
      }
      result.seatsLeft = left;
      await this.audit.log(actor, 'project.import_excel', 'Project', projectId, { rows: rows.length, added: result.added, errors: result.errors.length }, tx);
    }, { timeout: 60_000 });
    return result;
  }

  async invite(actor: AuthUser, projectId: string, emails: string[]) {
    const clean = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const bad = clean.filter((e) => !EMAIL_RE.test(e));
    if (bad.length) throw new BadRequestException(`Email không hợp lệ: ${bad.join(', ')}`);
    let sent = 0;
    await this.prisma.$transaction(async (tx) => {
      const { p } = await this.lockProject(tx, projectId);
      for (const email of clean) {
        const ex = await tx.projectMember.findUnique({ where: { projectId_email: { projectId, email } } });
        if (ex?.status === 'ACTIVE') continue;
        const token = randomToken();
        await tx.projectMember.upsert({
          where: { projectId_email: { projectId, email } },
          update: { status: 'INVITED', inviteTokenHash: sha256(token), joinedVia: 'invite' },
          create: { id: newId(), projectId, email, status: 'INVITED', joinedVia: 'invite', inviteTokenHash: sha256(token) },
        });
        await this.outbox.add(tx, {
          type: 'EmailRequested',
          payload: { to: email, subject: `Lời mời tham gia khóa học: ${p.name}`, body: `Bạn được mời tham gia dự án đào tạo "${p.name}".\nNhận lời mời: ${web()}/invite/${token}` },
        });
        sent++;
      }
      await this.audit.log(actor, 'project.invite', 'Project', projectId, { emails: clean }, tx);
    });
    return { sent };
  }

  async inviteInfo(token: string) {
    const m = await this.prisma.projectMember.findUnique({ where: { inviteTokenHash: sha256(token) }, include: { project: { include: { org: true, courses: { include: { course: { select: { title: true } } } } } } } });
    if (!m || m.status !== 'INVITED') throw new NotFoundException('Lời mời không hợp lệ hoặc đã được dùng');
    return { email: m.email, project: m.project.name, org: m.project.org.name, endsAt: m.project.endsAt, courses: m.project.courses.map((c) => c.course.title) };
  }

  async acceptInvite(user: AuthUser, token: string) {
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.projectMember.findUnique({ where: { inviteTokenHash: sha256(token) } });
      if (!m || m.status !== 'INVITED') throw new NotFoundException('Lời mời không hợp lệ hoặc đã được dùng');
      if (m.email !== user.email) throw new ForbiddenException(`Lời mời này dành cho ${m.email}. Hãy đăng nhập bằng email đó.`);
      const { p, seatsLeft } = await this.lockProject(tx, m.projectId);
      if (!m.activatedAt && seatsLeft <= 0) throw new ConflictException('Dự án đã hết suất. Hãy liên hệ đơn vị của bạn.');
      await tx.projectMember.update({ where: { id: m.id }, data: { status: 'ACTIVE', userId: user.id, activatedAt: new Date(), inviteTokenHash: null, fullName: user.fullName } });
      await this.grantProject(tx, p, user.id, 'PROJECT');
      return { ok: true, project: p.name };
    });
  }

  /** Sinh mã: trả bản rõ DUY NHẤT một lần, DB chỉ lưu băm. */
  async generateCodes(actor: AuthUser, projectId: string, count: number) {
    if (count < 1 || count > 1000) throw new BadRequestException('Mỗi lần sinh từ 1 đến 1.000 mã');
    const p = await this.assertCanView(actor, projectId);
    const codes: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < count; i++) {
        const code = newActivationCode();
        codes.push(code);
        await tx.activationCode.create({ data: { id: newId(), projectId, codeHash: sha256(normalizeCode(code)), hint: code.slice(-4) } });
      }
      await this.audit.log(actor, 'project.generate_codes', 'Project', projectId, { count }, tx);
    });
    return { project: p.name, codes };
  }

  async redeemCode(user: AuthUser, raw: string) {
    const norm = normalizeCode(raw);
    if (norm.length < 12) throw new BadRequestException('Mã kích hoạt không đúng');
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.activationCode.findUnique({ where: { codeHash: sha256(norm) } });
      if (!c) throw new BadRequestException('Mã kích hoạt không đúng');
      if (c.usedAt) throw new ConflictException(c.usedById === user.id ? 'Bạn đã dùng mã này rồi' : 'Mã này đã được sử dụng');
      const { p, seatsLeft } = await this.lockProject(tx, c.projectId);
      const ex = await tx.projectMember.findUnique({ where: { projectId_email: { projectId: p.id, email: user.email } } });
      if (ex?.status === 'ACTIVE') throw new ConflictException('Bạn đã là thành viên của dự án này');
      if (!ex?.activatedAt && seatsLeft <= 0) throw new ConflictException('Dự án đã hết suất');
      // Đánh dấu đã dùng có điều kiện để hai người nhập cùng mã cùng lúc chỉ một người thành công
      const upd = await tx.activationCode.updateMany({ where: { id: c.id, usedAt: null }, data: { usedAt: new Date(), usedById: user.id } });
      if (upd.count !== 1) throw new ConflictException('Mã này đã được sử dụng');
      await tx.projectMember.upsert({
        where: { projectId_email: { projectId: p.id, email: user.email } },
        update: { status: 'ACTIVE', userId: user.id, activatedAt: new Date(), joinedVia: 'code' },
        create: { id: newId(), projectId: p.id, email: user.email, fullName: user.fullName, userId: user.id, status: 'ACTIVE', joinedVia: 'code', activatedAt: new Date() },
      });
      await this.grantProject(tx, p, user.id, 'ACTIVATION_CODE');
      const courses = await tx.course.findMany({ where: { id: { in: p.courses.map((x) => x.courseId) } }, select: { title: true, slug: true, coverColor: true } });
      return { ok: true, project: p.name, endsAt: p.endsAt, courses };
    });
  }

  async removeMember(actor: AuthUser, projectId: string, memberId: string) {
    await this.prisma.$transaction(async (tx) => {
      const m = await tx.projectMember.findUnique({ where: { id: memberId } });
      if (!m || m.projectId !== projectId) throw new NotFoundException();
      await tx.projectMember.update({ where: { id: memberId }, data: { status: 'REMOVED', inviteTokenHash: null } });
      if (m.userId) {
        await tx.enrollment.updateMany({
          where: { userId: m.userId, sourceRef: projectId, source: { in: ['PROJECT', 'ACTIVATION_CODE'] }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await this.audit.log(actor, 'project.remove_member', 'Project', projectId, { email: m.email }, tx);
    });
    return { ok: true };
  }

  /** Báo cáo tiến độ nhóm: chỉ người học của dự án này. */
  async report(user: AuthUser, projectId: string) {
    const p = await this.assertCanView(user, projectId);
    const pcs = await this.prisma.projectCourse.findMany({ where: { projectId }, include: { course: { include: { versions: true } } } });
    // Tính theo phiên bản đang bán của từng khóa
    const courses = pcs.map((pc) => {
      const v: any = pc.course.versions.find((x) => x.id === pc.course.publishedVersionId)?.content ?? { sections: [] };
      return { courseId: pc.courseId, course: { title: pc.course.title, sections: v.sections as { lessons: { id: string }[] }[] } };
    });
    const members = await this.prisma.projectMember.findMany({ where: { projectId, status: 'ACTIVE' }, orderBy: { activatedAt: 'asc' } });
    const userIds = members.map((m) => m.userId!).filter(Boolean);
    const allLessonIds = courses.flatMap((c) => c.course.sections.flatMap((s) => s.lessons.map((l) => l.id)));
    const progress = await this.prisma.lessonProgress.findMany({
      where: { userId: { in: userIds }, lessonId: { in: allLessonIds }, completedAt: { not: null } },
      select: { userId: true, lessonId: true },
    });
    const doneBy = new Map<string, Set<string>>();
    for (const pr of progress) {
      if (!doneBy.has(pr.userId)) doneBy.set(pr.userId, new Set());
      doneBy.get(pr.userId)!.add(pr.lessonId);
    }
    const courseCols = courses.map((c) => ({ id: c.courseId, title: c.course.title, lessonIds: c.course.sections.flatMap((s) => s.lessons.map((l) => l.id)) }));
    const rows = members.map((m) => {
      const d = doneBy.get(m.userId!) ?? new Set();
      const perCourse = courseCols.map((c) => (c.lessonIds.length ? Math.round((c.lessonIds.filter((id) => d.has(id)).length / c.lessonIds.length) * 100) : 0));
      return { email: m.email, fullName: m.fullName, joinedVia: m.joinedVia, activatedAt: m.activatedAt, perCourse, completedAll: perCourse.every((x) => x === 100) };
    });
    const avg = (i: number) => (rows.length ? Math.round(rows.reduce((a, r) => a + r.perCourse[i], 0) / rows.length) : 0);
    return {
      project: { id: p.id, name: p.name, seats: p.seats, endsAt: p.endsAt },
      courses: courseCols.map((c, i) => ({ id: c.id, title: c.title, avgPercent: avg(i), completedCount: rows.filter((r) => r.perCourse[i] === 100).length })),
      rows,
      summary: { learners: rows.length, completedAll: rows.filter((r) => r.completedAll).length, notStarted: rows.filter((r) => r.perCourse.every((x) => x === 0)).length },
    };
  }

  async reportXlsx(user: AuthUser, projectId: string): Promise<{ name: string; buf: Buffer }> {
    const r = await this.report(user, projectId);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tiến độ');
    ws.addRow([`Báo cáo tiến độ: ${r.project.name}`]).font = { bold: true, size: 13 };
    ws.addRow([`Xuất lúc ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`]);
    ws.addRow([]);
    const head = ws.addRow(['Email', 'Họ tên', 'Tham gia qua', 'Ngày kích hoạt', ...r.courses.map((c) => `${c.title} (%)`), 'Hoàn thành tất cả']);
    head.font = { bold: true };
    for (const row of r.rows) {
      ws.addRow([row.email, row.fullName, { excel: 'File Excel', invite: 'Lời mời', code: 'Mã kích hoạt' }[row.joinedVia] ?? row.joinedVia,
        row.activatedAt ? new Date(row.activatedAt).toLocaleDateString('vi-VN') : '', ...row.perCourse, row.completedAll ? 'Có' : 'Chưa']);
    }
    ws.columns.forEach((c, i) => (c.width = i < 2 ? 28 : 18));
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return { name: `bao-cao-${projectId.slice(0, 8)}.xlsx`, buf };
  }

  async templateXlsx(): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Người học');
    ws.addRow(['Email', 'Họ tên']).font = { bold: true };
    ws.addRow(['nguyen.van.a@congty.vn', 'Nguyễn Văn A']);
    ws.columns.forEach((c) => (c.width = 30));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
