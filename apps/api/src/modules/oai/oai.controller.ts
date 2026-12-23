import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { PAGE, esc, decodeToken, encodeToken, envelope, error, header, iso, parseOaiDate, record, setSpec, slugFromOaiId, type OaiCourse } from './oai.js';

const SELECT = { id: true, slug: true, title: true, summary: true, instructor: true, category: true, level: true, updatedAt: true } as const;
const VERBS = new Set(['Identify', 'ListMetadataFormats', 'ListSets', 'ListIdentifiers', 'ListRecords', 'GetRecord']);
const ARGS: Record<string, string[]> = {
  Identify: [], ListMetadataFormats: ['identifier'], ListSets: [],
  ListIdentifiers: ['metadataPrefix', 'from', 'until', 'set', 'resumptionToken'], ListRecords: ['metadataPrefix', 'from', 'until', 'set', 'resumptionToken'],
  GetRecord: ['identifier', 'metadataPrefix'],
};

/**
 * Danh mục khóa học công khai theo OAI-PMH 2.0 (chỉ oai_dc), để thư viện số (UniLib) thu thập và cho tìm chung.
 * Chỉ bật khi OAI_PUBLISH=on. Chỉ khóa đã xuất bản và miễn phí; khóa trả phí khi OAI_INCLUDE_PAID=on; khóa riêng tư không bao giờ.
 * Khóa gỡ khỏi danh mục không để lại bản ghi xóa (deletedRecord=no): bên thu thập nên thu lại toàn bộ định kỳ.
 */
@Controller('oai')
export class OaiController {
  constructor(private prisma: PrismaService) {}

  @Public() @Get()
  async handle(@Query() q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    res.setHeader('cache-control', 'public, max-age=60');
    res.type('text/xml; charset=utf-8');
    if (process.env.OAI_PUBLISH !== 'on') return res.status(404).send(envelope('', {}, error('noRecordsMatch', 'OAI-PMH chưa bật')));
    const webOrigin = (process.env.WEB_ORIGIN ?? '').replace(/\/+$/, '');
    let host = 'lms'; try { host = new URL(webOrigin).hostname; } catch { /* dùng mặc định */ }
    const base = process.env.OAI_BASE_URL?.trim() || `${req.protocol}://${req.get('host')}${req.path}`;
    const verb = typeof q.verb === 'string' ? q.verb : '';
    const attrs: Record<string, string> = VERBS.has(verb) ? { verb, ...Object.fromEntries(Object.entries(q).filter(([k]) => k !== 'verb' && typeof q[k] === 'string')) } : {};
    const out = (body: string) => res.send(envelope(base, attrs, body));
    if (!VERBS.has(verb)) return out(error('badVerb', 'Verb không hợp lệ'));
    const extra = Object.keys(q).filter((k) => k !== 'verb' && !ARGS[verb].includes(k));
    if (extra.length) return out(error('badArgument', `Tham số không hợp lệ: ${extra.join(', ')}`));

    const access = process.env.OAI_INCLUDE_PAID === 'on' ? ['FREE', 'PAID'] : ['FREE'];
    const where = { status: 'PUBLISHED' as const, accessMode: { in: access as any } };

    if (verb === 'Identify') {
      const first = await this.prisma.course.findFirst({ where, orderBy: { updatedAt: 'asc' }, select: { updatedAt: true } });
      return out(`<Identify><repositoryName>${esc(process.env.OAI_NAME || 'Khóa học LMS')}</repositoryName><baseURL>${esc(base)}</baseURL><protocolVersion>2.0</protocolVersion><adminEmail>${esc(process.env.OAI_ADMIN_EMAIL || 'admin@example.invalid')}</adminEmail><earliestDatestamp>${iso(first?.updatedAt ?? new Date(0))}</earliestDatestamp><deletedRecord>no</deletedRecord><granularity>YYYY-MM-DDThh:mm:ssZ</granularity></Identify>`);
    }
    if (verb === 'ListMetadataFormats') {
      if (q.identifier) { const slug = slugFromOaiId(host, q.identifier); if (!slug || !(await this.prisma.course.findFirst({ where: { ...where, slug }, select: { id: true } }))) return out(error('idDoesNotExist', 'Không có bản ghi')); }
      return out('<ListMetadataFormats><metadataFormat><metadataPrefix>oai_dc</metadataPrefix><schema>http://www.openarchives.org/OAI/2.0/oai_dc.xsd</schema><metadataNamespace>http://www.openarchives.org/OAI/2.0/oai_dc/</metadataNamespace></metadataFormat></ListMetadataFormats>');
    }
    if (verb === 'ListSets') {
      const cats = [...new Set((await this.prisma.course.findMany({ where, select: { category: true } })).map((c) => c.category))].sort();
      if (!cats.length) return out(error('noSetHierarchy', 'Chưa có set'));
      return out(`<ListSets>${cats.map((c) => `<set><setSpec>${setSpec(c)}</setSpec><setName>${c.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</setName></set>`).join('')}</ListSets>`);
    }
    if (verb === 'GetRecord') {
      if (!q.identifier || q.metadataPrefix !== 'oai_dc') return out(error(q.metadataPrefix && q.metadataPrefix !== 'oai_dc' ? 'cannotDisseminateFormat' : 'badArgument', 'Cần identifier và metadataPrefix=oai_dc'));
      const slug = slugFromOaiId(host, q.identifier);
      const c = slug ? await this.prisma.course.findFirst({ where: { ...where, slug }, select: SELECT }) : null;
      return out(c ? `<GetRecord>${record(host, webOrigin, c as OaiCourse)}</GetRecord>` : error('idDoesNotExist', 'Không có bản ghi'));
    }

    // ListIdentifiers, ListRecords
    let from: Date | undefined, until: Date | undefined, set: string | undefined, after: { at: Date; id: string } | undefined;
    if (q.resumptionToken) {
      if (Object.keys(q).length > 2) return out(error('badArgument', 'resumptionToken không đi cùng tham số khác'));
      const t = decodeToken(q.resumptionToken);
      if (!t) return out(error('badResumptionToken', 'resumptionToken không hợp lệ'));
      ({ from, until, set } = t); after = { at: t.at, id: t.id };
    } else {
      if (q.metadataPrefix !== 'oai_dc') return out(error(q.metadataPrefix ? 'cannotDisseminateFormat' : 'badArgument', 'Cần metadataPrefix=oai_dc'));
      if (q.from) { from = parseOaiDate(q.from) ?? undefined; if (!from) return out(error('badArgument', 'from sai dạng')); }
      if (q.until) { until = parseOaiDate(q.until, true) ?? undefined; if (!until) return out(error('badArgument', 'until sai dạng')); }
      if (from && until && from > until) return out(error('badArgument', 'from lớn hơn until'));
      set = q.set || undefined;
    }
    // Tập có thể lớn: lấy theo (updatedAt, id), lọc set ở bộ nhớ vì set là chuẩn hóa từ category
    const rows: OaiCourse[] = [];
    let cursor = after;
    for (let guard = 0; guard < 50 && rows.length < PAGE + 1; guard++) {
      const batch = await this.prisma.course.findMany({
        where: {
          ...where,
          ...(from || until ? { updatedAt: { ...(from ? { gte: from } : {}), ...(until ? { lte: until } : {}) } } : {}),
          ...(cursor ? { OR: [{ updatedAt: { gt: cursor.at } }, { updatedAt: cursor.at, id: { gt: cursor.id } }] } : {}),
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: PAGE + 1, select: SELECT,
      }) as OaiCourse[];
      for (const c of batch) if (!set || setSpec(c.category) === set) rows.push(c);
      if (batch.length < PAGE + 1) break;
      cursor = { at: batch[batch.length - 1].updatedAt, id: batch[batch.length - 1].id };
    }
    if (!rows.length) return out(error('noRecordsMatch', 'Không có bản ghi'));
    const page = rows.slice(0, PAGE);
    const token = rows.length > PAGE ? `<resumptionToken>${encodeToken({ at: page[page.length - 1].updatedAt, id: page[page.length - 1].id, from, until, set })}</resumptionToken>` : '';
    const items = page.map((c) => (verb === 'ListRecords' ? record(host, webOrigin, c) : header(host, c))).join('');
    return out(`<${verb}>${items}${token}</${verb}>`);
  }
}
