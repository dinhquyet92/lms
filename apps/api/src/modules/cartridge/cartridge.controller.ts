import { BadRequestException, Controller, Get, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname } from 'node:path';
import type { Response } from 'express';
import { storage } from '../../adapters/storage.js';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { newId } from '../../common/ids.js';
import { PrismaService } from '../../common/prisma.service.js';
import { courseForEdit } from '../../common/ownership.js';
import { normalizeQuestion } from '../assessment/grade.js';
import { RESOURCE_TYPES, slugify } from '../catalog/authoring.controller.js';
import { sendDownload } from '../learning/learning.controller.js';
import { webOrigin } from '../packages/token.js';
import { exportCc, importCc, isPrivateHost } from './cc.js';
import { libraryConfig, publicUrls } from '../library/dspace.js';
import { withImportSlot } from '../../common/zip-limits.js';

@Roles('INSTRUCTOR') @Controller('admin')
export class CartridgeController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  private async draft(id: string, u: AuthUser) {
    await courseForEdit(this.prisma, u, id);
    return this.prisma.course.findUniqueOrThrow({
      where: { id },
      include: { sections: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { lessons: { where: { deletedAt: null }, orderBy: { position: 'asc' }, include: { resources: { where: { deletedAt: null }, orderBy: { position: 'asc' } }, quiz: { include: { questions: { where: { deletedAt: null }, orderBy: { position: 'asc' } } } }, assignment: true, libraryRefs: { where: { deletedAt: null }, orderBy: { position: 'asc' } } } } } } },
    });
  }

  private async build(id: string, u: AuthUser) {
    const c = await this.draft(id, u);
    const cfg = libraryConfig();
    const ui = cfg ? (await publicUrls(cfg).catch(() => null))?.ui ?? null : null;
    const libraryUi = ui && !isPrivateHost(ui) ? ui : null;
    const out = await exportCc({ title: c.title, summary: c.summary, slug: c.slug, sections: c.sections as any }, (k) => storage().getBuffer(k), webOrigin(), libraryUi);
    if (ui && !libraryUi) out.skipped.push('Địa chỉ giao diện thư viện là địa chỉ nội bộ nên không đưa vào gói gửi ra ngoài; đặt LIBRARY_DSPACE_UI_URL thành địa chỉ công khai');
    return { c, ...out };
  }

  /** Xem trước khi xuất: những phần không chuyển được sang Common Cartridge. */
  @Get('courses/:id/export-check')
  async check(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const { skipped, buffer } = await this.build(id, u);
    return { skipped, sizeBytes: buffer.length };
  }

  @Get('courses/:id/export.imscc')
  async exportFile(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const { c, buffer } = await this.build(id, u);
    await this.audit.log(u, 'course.export.cc', 'Course', id, { size: buffer.length });
    sendDownload(res, `${c.slug}.imscc`);
    res.send(buffer);
  }

  /** Nhập gói Common Cartridge (.imscc) thành một khóa học nháp mới do người nhập phụ trách. */
  @Post('courses/import-cc')
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: 500 * 1024 * 1024 } }))
  async importFile(@UploadedFile() file: { path: string; originalname: string } | undefined, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn tệp .imscc');
    try {
      let cc;
      try { cc = await withImportSlot(async () => importCc(await readFile(file.path))); } catch (e: any) { throw new BadRequestException(e.message); }
      const skipped = [...cc.skipped];
      let slug = slugify(cc.title) || 'khoa-hoc';
      if (await this.prisma.course.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36)}`;
      const platform = await this.prisma.organization.findFirst({ where: { isPlatform: true } });
      const courseId = newId();
      const uploads: { key: string; data: Buffer; mime: string }[] = [];
      let lessons = 0, questions = 0;
      await this.prisma.$transaction(async (tx) => {
        await tx.course.create({ data: { id: courseId, orgId: platform?.id ?? u.orgId!, slug, title: cc.title.slice(0, 200), summary: cc.summary, description: '', instructor: u.fullName, ownerId: u.id, accessMode: 'PAID', priceVnd: 0n, outcomes: [], requirements: [], hasDraftChanges: true } });
        for (const [si, s] of cc.sections.entries()) {
          const sectionId = newId();
          await tx.section.create({ data: { id: sectionId, courseId, title: s.title.slice(0, 200), position: si } });
          for (const [li, l] of s.lessons.entries()) {
            const lessonId = newId();
            await tx.lesson.create({ data: { id: lessonId, sectionId, title: l.title.slice(0, 200), kind: l.kind, body: l.body.slice(0, 50_000), bodyFormat: 'MARKDOWN', position: li, minReadSec: 0 } });
            lessons++;
            if (l.kind === 'QUIZ') {
              const quizId = newId();
              await tx.quiz.create({ data: { id: quizId, lessonId, ...(l.quiz?.timeLimitSec ? { timeLimitSec: Math.min(14400, l.quiz.timeLimitSec) } : {}), ...(l.quiz?.maxAttempts ? { maxAttempts: Math.min(20, l.quiz.maxAttempts) } : {}) } });
              let pos = 0;
              for (const q of l.questions ?? []) {
                const r = normalizeQuestion(q);
                if ('error' in r) { skipped.push(`Bài kiểm tra "${l.title}": bỏ một câu (${r.error})`); continue; }
                await tx.question.create({ data: { id: newId(), quizId, ...r.q, options: r.q.options as any, data: (r.q.data ?? {}) as any, position: pos++ } as any });
                questions++;
              }
            }
            for (const [fi, f] of l.files.entries()) {
              const ext = extname(f.name).toLowerCase();
              const mime = RESOURCE_TYPES[ext];
              if (!mime) { skipped.push(`Bài "${l.title}": bỏ tệp ${f.name} (định dạng không nhận làm tài liệu)`); continue; }
              const rid = newId(), key = `resources/${lessonId}/${rid}${ext}`;
              uploads.push({ key, data: f.data, mime });
              await tx.lessonResource.create({ data: { id: rid, lessonId, title: f.name.replace(/\.[^.]+$/, ''), filename: f.name, mime, sizeBytes: BigInt(f.data.length), storageKey: key, position: fi, createdById: u.id } });
            }
          }
        }
      }, { timeout: 60_000 });
      for (const x of uploads) await storage().put(x.key, x.data, x.mime);
      await this.audit.log(u, 'course.import.cc', 'Course', courseId, { lessons, questions, skipped: skipped.length });
      return { id: courseId, slug, title: cc.title, sections: cc.sections.length, lessons, questions, skipped };
    } finally {
      await rm(file.path, { force: true });
    }
  }
}
