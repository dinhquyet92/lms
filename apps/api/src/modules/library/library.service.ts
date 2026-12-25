import { BadRequestException, Injectable, OnModuleInit, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { newId } from '../../common/ids.js';
import { PrismaService } from '../../common/prisma.service.js';
import {
  discoverLibrary, fileLink, fromOaiRecord, isUuid, itemLink, libraryConfig, LibraryError, oaiPage, publicUrls, restItem, restSearch, rootInfo,
  type LibItem, type LibraryConfig,
} from './dspace.js';
import { READINGLIST_UPDATED, WEBHOOK_PING, type CloudEvent } from './webhook.js';

const SYNC_ID = 'dspace';
const PAGE = 10;

/** Đổi lỗi thư viện thành lỗi HTTP có lời nhắn tiếng Việt. */
export function libFail(e: unknown): never {
  if (e instanceof LibraryError) throw new ServiceUnavailableException(e.message);
  throw e;
}

export function requireConfig(): LibraryConfig {
  const c = libraryConfig();
  if (!c) throw new ServiceUnavailableException('Chưa kết nối thư viện số. Quản trị đặt LIBRARY_DSPACE_URL (xem hướng dẫn cài đặt, mục Thư viện số)');
  return c;
}

/** Tài liệu như học viên thấy: thông tin mô tả, ghi chú giảng viên, liên kết mở trên thư viện. */
export function refView(r: any, urls: { ui: string | null; server: string | null }) {
  const files = (Array.isArray(r.files) ? r.files : []).map((f: any) => ({ id: f.id, name: f.name, mime: f.mime ?? null, sizeBytes: Number(f.sizeBytes ?? 0), open: !!f.open, url: fileLink(urls, f) }));
  return {
    id: r.id, title: r.title, authors: r.authors ?? [], year: r.year, itemType: r.itemType, publisher: r.publisher, abstract: r.abstract ?? '',
    subjects: r.subjects ?? [], handle: r.handle, access: r.missing ? 'MISSING' : r.access, note: r.note ?? '', required: !!r.required,
    itemUrl: r.missing ? null : itemLink(urls.ui, r), files: r.missing ? [] : files, checkedAt: r.checkedAt,
  };
}

const toRefData = (it: LibItem) => ({
  source: it.source, itemId: it.itemId, handle: it.handle, title: it.title, authors: it.authors, year: it.year, itemType: it.itemType,
  publisher: it.publisher, abstract: it.abstract, subjects: it.subjects, language: it.language, access: it.access, files: it.files as any,
});

@Injectable()
export class LibraryService implements OnModuleInit {
  constructor(private prisma: PrismaService) {}

  /** Có LIBRARY_UNILIB_URL thì đọc /.well-known/unilib lúc khởi động và làm mới mỗi 10 phút. */
  onModuleInit() {
    if (!process.env.LIBRARY_UNILIB_URL) return;
    void discoverLibrary(true);
    setInterval(() => void discoverLibrary(true), 10 * 60_000).unref();
  }

  async status() {
    await discoverLibrary();
    const cfg = libraryConfig();
    if (!cfg) return { enabled: false };
    const sync = await this.prisma.librarySync.findUnique({ where: { id: SYNC_ID } });
    const urls = await publicUrls(cfg);
    let ok = true; let error: string | null = null; let info: any = null;
    if (cfg.mode === 'rest') {
      try { info = await rootInfo(cfg, true); } catch (e: any) { ok = false; error = e?.message ?? String(e); }
    } else {
      ok = !!sync?.lastOkAt && !sync.lastError; error = sync?.lastError ?? (sync?.lastOkAt ? null : 'Chưa thu thập lần nào');
    }
    const records = cfg.mode === 'oai' ? await this.prisma.libraryRecord.count({ where: { deleted: false } }) : null;
    const refs = await this.prisma.libraryRef.count({ where: { deletedAt: null } });
    return {
      enabled: true, mode: cfg.mode, ok, error, name: cfg.name ?? info?.name ?? 'Thư viện số', version: info?.version ?? null,
      ui: urls.ui, scope: cfg.scope, oaiSet: cfg.oaiSet, records, refs, refreshHours: cfg.refreshHours,
      sync: sync ? { lastRunAt: sync.lastRunAt, lastOkAt: sync.lastOkAt, lastError: sync.lastError, records: sync.records, pending: !!sync.resumeToken } : null,
    };
  }

  /**
   * Nhận một sự kiện webhook của UniLib. Khử trùng theo id; sự kiện cũ hơn sự kiện đã nhận cho cùng học phần thì bỏ.
   * readinglist.updated chỉ ghi gợi ý (mở lại nếu danh mục đổi): không tự gắn gì vào khóa.
   */
  async receiveEvent(ev: CloudEvent): Promise<{ status: 'applied' | 'duplicate' | 'stale' | 'ignored' }> {
    if (ev.type === WEBHOOK_PING) return { status: 'ignored' };
    if (ev.type !== READINGLIST_UPDATED) return { status: 'ignored' };
    const code = typeof ev.data.courseCode === 'string' ? ev.data.courseCode.trim().slice(0, 60) : '';
    const ids = Array.isArray(ev.data.instanceIds) ? [...new Set<string>(ev.data.instanceIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300))].slice(0, 500) : null;
    if (!code || !ids) return { status: 'ignored' };
    return this.prisma.$transaction(async (tx) => {
      const seen = await tx.libraryWebhookEvent.createMany({ data: [{ id: ev.id, type: ev.type }], skipDuplicates: true });
      if (seen.count === 0) return { status: 'duplicate' as const };
      const cur = await tx.readingListSuggestion.findUnique({ where: { courseCode: code } });
      if (cur && cur.eventTime >= ev.time) return { status: 'stale' as const };
      const same = cur && cur.instanceIds.length === ids.length && cur.instanceIds.every((x, i) => x === ids[i]);
      await tx.readingListSuggestion.upsert({
        where: { courseCode: code },
        create: { id: newId(), courseCode: code, instanceIds: ids, eventId: ev.id, eventTime: ev.time },
        update: { instanceIds: ids, eventId: ev.id, eventTime: ev.time, receivedAt: new Date(), ...(same ? {} : { status: 'OPEN' }) },
      });
      // Giữ bảng khử trùng gọn: UniLib thử lại tối đa 24 giờ
      await tx.libraryWebhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
      return { status: 'applied' as const };
    });
  }

  /** Gợi ý cho một khóa: tài liệu mới trong danh mục học liệu của học phần mà khóa chưa gắn vào bài nào. */
  async suggestionsForCourse(courseId: string) {
    const course = await this.prisma.course.findUnique({ where: { id: courseId }, select: { libraryCourseCode: true } });
    const code = course?.libraryCourseCode?.trim();
    if (!code) return { code: null, open: false, items: [], total: 0, attached: 0 };
    const sug = await this.prisma.readingListSuggestion.findUnique({ where: { courseCode: code } });
    if (!sug || sug.status !== 'OPEN') return { code, open: false, items: [], total: sug?.instanceIds.length ?? 0, attached: 0, eventTime: sug?.eventTime ?? null };
    const refs = await this.prisma.libraryRef.findMany({ where: { deletedAt: null, lesson: { deletedAt: null, section: { courseId, deletedAt: null } } }, select: { itemId: true } });
    const have = new Set(refs.map((r) => r.itemId));
    const fresh = sug.instanceIds.filter((id) => !have.has(id));
    const cfg = libraryConfig();
    const urls = cfg ? await publicUrls(cfg) : { ui: null, server: null };
    const items: any[] = [];
    for (const id of fresh.slice(0, 20)) {
      try {
        const it = await this.fetchItem(id);
        items.push({ itemId: it.itemId, title: it.title, authors: it.authors, year: it.year, itemType: it.itemType, access: it.access, itemUrl: itemLink(urls.ui, it) });
      } catch { /* tài liệu đã rút hoặc không công khai: bỏ qua */ }
    }
    return { code, open: items.length > 0, items, total: sug.instanceIds.length, attached: sug.instanceIds.length - fresh.length, more: Math.max(0, fresh.length - 20), eventTime: sug.eventTime };
  }

  async dismissSuggestion(courseId: string) {
    const course = await this.prisma.course.findUnique({ where: { id: courseId }, select: { libraryCourseCode: true } });
    const code = course?.libraryCourseCode?.trim();
    if (!code) throw new BadRequestException('Khóa chưa khai mã học phần thư viện');
    await this.prisma.readingListSuggestion.updateMany({ where: { courseCode: code }, data: { status: 'DISMISSED' } });
    return { ok: true };
  }

  /** Tên thư viện hiện cho học viên: LIBRARY_NAME, không thì tên DSpace tự báo. */
  async displayName() {
    const cfg = libraryConfig();
    if (!cfg) return 'Thư viện số';
    return cfg.name ?? (cfg.mode === 'rest' ? (await rootInfo(cfg).catch(() => null))?.name : null) ?? 'Thư viện số';
  }

  async search(q: string, page: number, withFiles: boolean) {
    const cfg = requireConfig();
    if (cfg.mode === 'rest') {
      const r = await restSearch(cfg, { q, page, size: PAGE, withFiles }).catch(libFail);
      const urls = await publicUrls(cfg);
      return { ...r, items: r.items.map((x) => ({ ...x, itemUrl: itemLink(urls.ui, x) })) };
    }
    // OAI: tìm trên bản sao đã thu thập, khớp cả khi gõ không dấu
    const term = q.trim().slice(0, 200);
    const where = term ? `f_library_text(title, authors, subjects) LIKE '%' || f_unaccent(lower($1)) || '%'` : 'true';
    const args = term ? [term] : [];
    const rows: any[] = await this.prisma.$queryRawUnsafe(
      `SELECT * FROM "LibraryRecord" WHERE deleted = false AND ${where} ORDER BY datestamp DESC LIMIT ${PAGE} OFFSET ${page * PAGE}`, ...args);
    const [{ n }] = await this.prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int AS n FROM "LibraryRecord" WHERE deleted = false AND ${where}`, ...args);
    return { total: n, page, size: PAGE, items: rows.map((r) => ({ ...fromOaiRecord(r), itemUrl: r.itemUrl ?? itemLink(cfg.ui, { source: 'oai', itemId: r.identifier, handle: r.handle }) })) };
  }

  /** Đọc một tài liệu từ thư viện (không tin thông tin trình duyệt gửi lên). */
  async fetchItem(itemId: string): Promise<LibItem> {
    const cfg = requireConfig();
    if (cfg.mode === 'rest') {
      const it = await restItem(cfg, itemId).catch(libFail);
      if (!it) throw new NotFoundException('Không tìm thấy tài liệu trên thư viện, hoặc tài liệu không công khai');
      if (it.withdrawn) throw new BadRequestException('Tài liệu đã bị thư viện rút lại');
      return it;
    }
    const r = await this.prisma.libraryRecord.findUnique({ where: { identifier: itemId } });
    if (!r || r.deleted) throw new NotFoundException('Không tìm thấy tài liệu trong bản thu thập của thư viện');
    return fromOaiRecord(r);
  }

  /**
   * Tải tệp .zip mở công khai của một tài liệu về thư mục tạm, để nhập thành gói SCORM, cmi5. Chỉ chế độ REST; chỉ tệp mà thư viện
   * báo mở cho người ẩn danh; địa chỉ lấy từ cấu hình chứ không từ trình duyệt; không theo chuyển hướng; chặn quá `maxBytes`.
   * Người gọi xóa tệp tạm.
   */
  async downloadPackage(itemId: string, maxBytes: number): Promise<{ path: string; name: string }> {
    const cfg = requireConfig();
    if (cfg.mode !== 'rest' || !cfg.base) throw new BadRequestException('Chỉ nhập được gói từ thư viện nối bằng REST (DSpace 7 trở lên, UniLib)');
    const it = await this.fetchItem(itemId);
    const zips = it.files.filter((f) => /\.zip$/i.test(f.name) && isUuid(f.id));
    const open = zips.filter((f) => f.open);
    if (!zips.length) throw new BadRequestException('Tài liệu này không có tệp .zip');
    if (!open.length) throw new BadRequestException('Tệp .zip của tài liệu không mở công khai, LMS không tải được. Nhờ thư viện mở tệp hoặc tải gói lên tay');
    if (open.length > 1) throw new BadRequestException(`Tài liệu có ${open.length} tệp .zip (${open.map((f) => f.name).join(', ')}). Chỉ nhập được khi có đúng một tệp`);
    const f = open[0];
    if (f.sizeBytes > maxBytes) throw new BadRequestException('Gói lớn hơn giới hạn 500 MB');
    let r: Response;
    try {
      r = await fetch(`${cfg.base}/api/core/bitstreams/${f.id}/content`, { redirect: 'manual', headers: { 'user-agent': 'LMS-DSpace/1.0', accept: '*/*' }, signal: AbortSignal.timeout(Number(process.env.LIBRARY_DOWNLOAD_TIMEOUT_MS ?? 120_000)) });
    } catch { throw new LibraryError('Không tải được tệp từ thư viện số'); }
    if (!r.ok || !r.body) throw new LibraryError(r.status === 401 || r.status === 403 ? 'Thư viện không cho tải tệp này' : `Thư viện số báo lỗi ${r.status} khi tải tệp`);
    const path = join(tmpdir(), `lms-lib-${newId()}.zip`);
    let n = 0;
    const limit = async function* (src: AsyncIterable<Uint8Array>) { for await (const c of src) { n += c.length; if (n > maxBytes) throw new BadRequestException('Gói lớn hơn giới hạn 500 MB'); yield c; } };
    try { await pipeline(Readable.fromWeb(r.body as any), limit as any, createWriteStream(path)); }
    catch (e) { await rm(path, { force: true }); throw e; }
    return { path, name: f.name };
  }

  async detail(itemId: string) {
    const cfg = requireConfig();
    const it = await this.fetchItem(itemId);
    const urls = await publicUrls(cfg);
    return { ...it, itemUrl: itemLink(urls.ui, it), files: it.files.map((f) => ({ ...f, url: fileLink(urls, f) })) };
  }

  async attach(lessonId: string, itemId: string, note: string, required: boolean, actorId: string) {
    const it = await this.fetchItem(itemId);
    const dup = await this.prisma.libraryRef.findFirst({ where: { lessonId, itemId: it.itemId, deletedAt: null } });
    if (dup) throw new BadRequestException('Tài liệu này đã gắn vào bài');
    const count = await this.prisma.libraryRef.count({ where: { lessonId, deletedAt: null } });
    if (count >= 30) throw new BadRequestException('Mỗi bài gắn tối đa 30 tài liệu thư viện');
    const last = await this.prisma.libraryRef.findFirst({ where: { lessonId }, orderBy: { position: 'desc' } });
    return this.prisma.libraryRef.create({
      data: { id: newId(), lessonId, ...toRefData(it), note, required, position: (last?.position ?? -1) + 1, createdById: actorId, checkedAt: new Date() },
    });
  }

  /** Cập nhật thông tin và quyền tải của một tài liệu đã gắn. Thư viện không còn trả tài liệu thì đánh dấu missing. */
  async refresh(ref: { id: string; source: string; itemId: string }) {
    const cfg = libraryConfig();
    if (!cfg || cfg.mode !== ref.source) return 'skipped' as const;
    try {
      const it = cfg.mode === 'rest' ? await restItem(cfg, ref.itemId) : await this.prisma.libraryRecord.findUnique({ where: { identifier: ref.itemId } }).then((r) => (r && !r.deleted ? fromOaiRecord(r) : null));
      if (!it || it.withdrawn) { await this.prisma.libraryRef.update({ where: { id: ref.id }, data: { missing: true, checkedAt: new Date() } }); return 'missing' as const; }
      await this.prisma.libraryRef.update({ where: { id: ref.id }, data: { ...toRefData(it), missing: false, checkedAt: new Date() } });
      return 'ok' as const;
    } catch (e) {
      // Thư viện tạm lỗi: giữ thông tin cũ, lần sau thử lại
      if (e instanceof LibraryError) return 'error' as const;
      throw e;
    }
  }

  async refreshCourse(courseId: string) {
    const refs = await this.prisma.libraryRef.findMany({ where: { deletedAt: null, lesson: { section: { courseId } } } });
    const out = { ok: 0, missing: 0, error: 0, skipped: 0 };
    for (const r of refs) out[await this.refresh(r)]++;
    return { total: refs.length, ...out };
  }

  /** Worker: cập nhật các tài liệu đã lâu chưa kiểm tra (mọi tài liệu, kể cả đã gỡ khỏi bản nháp nhưng còn trong phiên bản đang bán). */
  async refreshDue(limit = 200) {
    const cfg = libraryConfig();
    if (!cfg) return { checked: 0 };
    const before = new Date(Date.now() - cfg.refreshHours * 3600_000);
    const refs = await this.prisma.libraryRef.findMany({ where: { checkedAt: { lt: before } }, orderBy: { checkedAt: 'asc' }, take: limit });
    let checked = 0;
    for (const r of refs) { if ((await this.refresh(r)) !== 'skipped') checked++; }
    return { checked };
  }

  /**
   * Thu thập OAI-PMH (chế độ oai). Một lượt đọc hết danh sách từ mốc from (lần đầu: từ đầu; các lần sau: mốc lần trước lùi 1 ngày).
   * Mỗi lần chạy đọc tối đa maxPages trang (LIBRARY_OAI_MAX_PAGES, mặc định 50); chưa hết thì lưu resumptionToken,
   * lần sau đọc tiếp đúng chỗ dở. Mốc lastFrom chỉ tiến lên khi cả lượt đọc xong, nên không bỏ sót bản ghi.
   * Thư viện báo token hết hạn (badResumptionToken) thì đọc lại lượt đó từ mốc from của nó.
   */
  async harvest(opts: { full?: boolean; maxPages?: number } = {}) {
    const cfg = requireConfig();
    if (cfg.mode !== 'oai') throw new BadRequestException('Thư viện đang nối qua REST API, không cần thu thập OAI-PMH');
    const maxPages = Math.max(1, opts.maxPages ?? (Number(process.env.LIBRARY_OAI_MAX_PAGES ?? 50) || 50));
    const sync = await this.prisma.librarySync.upsert({ where: { id: SYNC_ID }, update: { lastRunAt: new Date() }, create: { id: SYNC_ID, lastRunAt: new Date() } });
    const resuming = !opts.full && !!sync.resumeToken;
    const from = resuming ? sync.passFrom : opts.full || !sync.lastFrom ? null : new Date(sync.lastFrom.getTime() - 86_400_000);
    let token: string | null = resuming ? sync.resumeToken : null;
    let passMax: Date | null = resuming ? sync.passMax : null;
    if (!resuming) await this.prisma.librarySync.update({ where: { id: SYNC_ID }, data: { resumeToken: null, passFrom: from, passMax: null } });
    let pages = 0; let n = 0; let restarted = false;
    try {
      for (;;) {
        let r;
        try { r = await oaiPage(cfg, { token, from }); }
        catch (e) {
          // Token cũ hết hạn ở thư viện: đọc lại lượt này từ mốc from của nó (một lần)
          if (e instanceof LibraryError && e.code === 'badResumptionToken' && token && !restarted) { restarted = true; token = null; continue; }
          throw e;
        }
        for (const x of r.records) {
          const data = { handle: x.handle, title: x.title, authors: x.authors, year: x.year, itemType: x.itemType, publisher: x.publisher, abstract: x.abstract, subjects: x.subjects, language: x.language, formats: x.formats, itemUrl: x.itemUrl, datestamp: x.datestamp, deleted: x.deleted };
          await this.prisma.libraryRecord.upsert({ where: { identifier: x.identifier }, update: data, create: { identifier: x.identifier, ...data } });
          if (!passMax || x.datestamp > passMax) passMax = x.datestamp;
          n++;
        }
        token = r.token; pages++;
        // Ghi tiến độ sau mỗi trang: dừng giữa chừng (lỗi, khởi động lại) thì lần sau đọc tiếp từ đây
        await this.prisma.librarySync.update({ where: { id: SYNC_ID }, data: { resumeToken: token, passMax } });
        if (!token || pages >= maxPages) break;
      }
      const done = !token;
      await this.prisma.librarySync.update({
        where: { id: SYNC_ID },
        data: {
          lastOkAt: new Date(), lastError: null, records: await this.prisma.libraryRecord.count({ where: { deleted: false } }),
          ...(done ? { lastFrom: passMax ?? sync.lastFrom, resumeToken: null, passFrom: null, passMax: null } : {}),
        },
      });
      return { harvested: n, pages, more: !done };
    } catch (e: any) {
      await this.prisma.librarySync.update({ where: { id: SYNC_ID }, data: { lastError: String(e?.message ?? e).slice(0, 500) } });
      if (e instanceof LibraryError) libFail(e);
      throw e;
    }
  }

  /** Tài liệu thư viện của các bài trong một phiên bản (theo mã đã chụp lúc xuất bản), xếp theo thứ tự đã chụp. */
  async viewsFor(entries: { id: string; note?: string; required?: boolean }[]) {
    if (!entries.length) return [];
    const cfg = libraryConfig();
    const urls = cfg ? await publicUrls(cfg) : { ui: null, server: null };
    const rows = await this.prisma.libraryRef.findMany({ where: { id: { in: entries.map((e) => e.id) } } });
    const by = new Map(rows.map((r) => [r.id, r]));
    return entries.filter((e) => by.has(e.id)).map((e) => {
      const r = by.get(e.id)!;
      // Ghi chú và "bắt buộc đọc" theo phiên bản đã xuất bản; thông tin mô tả, quyền tải theo lần kiểm tra mới nhất
      return refView({ ...r, note: e.note ?? r.note, required: e.required ?? r.required }, urls);
    });
  }
}
