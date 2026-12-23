import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OaiController } from './oai.controller.js';

const mk = (i: number) => ({ id: `id${String(i).padStart(4, '0')}`, slug: `k${i}`, title: `Khóa ${i}`, summary: 's', instructor: 'GV', category: i % 2 ? 'Lập trình' : 'Kỹ năng', level: 'Cơ bản', updatedAt: new Date(Date.UTC(2026, 11, 1, 0, 0, i)) });
const all = Array.from({ length: 250 }, (_, i) => mk(i));
// Prisma giả: lọc theo updatedAt/id như truy vấn thật
const prisma: any = { course: {
  findFirst: async ({ where }: any) => all.find((c) => !where.slug || c.slug === where.slug) ?? null,
  findMany: async ({ where, take, select }: any) => {
    let r = all.filter((c) => !where.updatedAt || ((!where.updatedAt.gte || c.updatedAt >= where.updatedAt.gte) && (!where.updatedAt.lte || c.updatedAt <= where.updatedAt.lte)));
    if (where.OR) r = r.filter((c) => c.updatedAt > where.OR[0].updatedAt.gt || (+c.updatedAt === +where.OR[1].updatedAt && c.id > where.OR[1].id.gt));
    return (take ? r.slice(0, take) : r).map((c) => (select?.category && Object.keys(select).length === 1 ? { category: c.category } : c));
  },
} };
const call = async (q: Record<string, string>) => {
  let body = '', status = 200;
  const res: any = { setHeader() {}, type() {}, status(s: number) { status = s; return res; }, send(b: string) { body = b; return res; } };
  await new OaiController(prisma).handle(q, { protocol: 'https', get: () => 'lms.x', path: '/oai' } as any, res);
  return { body, status };
};
const env = { ...process.env };
beforeEach(() => { process.env.OAI_PUBLISH = 'on'; process.env.WEB_ORIGIN = 'https://lms.x'; });
afterEach(() => { process.env = { ...env }; });

describe('OaiController', () => {
  it('tắt thì 404', async () => { process.env.OAI_PUBLISH = ''; expect((await call({ verb: 'Identify' })).status).toBe(404); });
  it('verb sai, tham số thừa, thiếu metadataPrefix', async () => {
    expect((await call({ verb: 'Foo' })).body).toContain('code="badVerb"');
    expect((await call({ verb: 'Identify', x: '1' })).body).toContain('code="badArgument"');
    expect((await call({ verb: 'ListRecords' })).body).toContain('code="badArgument"');
    expect((await call({ verb: 'ListRecords', metadataPrefix: 'marc' })).body).toContain('code="cannotDisseminateFormat"');
  });
  it('phân trang bằng resumptionToken: đủ 250 bản ghi, không trùng, không sót', async () => {
    const seen: string[] = [];
    let r = await call({ verb: 'ListIdentifiers', metadataPrefix: 'oai_dc' });
    for (let n = 0; n < 5; n++) {
      seen.push(...[...r.body.matchAll(/<identifier>oai:lms\.x:(k\d+)</g)].map((m) => m[1]));
      const t = r.body.match(/<resumptionToken>([^<]+)</)?.[1];
      if (!t) break;
      r = await call({ verb: 'ListIdentifiers', resumptionToken: t });
    }
    expect(seen.length).toBe(250);
    expect(new Set(seen).size).toBe(250);
  });
  it('lọc set, GetRecord và id lạ', async () => {
    const s = await call({ verb: 'ListIdentifiers', metadataPrefix: 'oai_dc', set: 'lap_trinh' });
    expect((s.body.match(/<header>/g) ?? []).length).toBe(100);
    expect((await call({ verb: 'GetRecord', identifier: 'oai:lms.x:k5', metadataPrefix: 'oai_dc' })).body).toContain('<dc:title>Khóa 5</dc:title>');
    expect((await call({ verb: 'GetRecord', identifier: 'oai:khac:k5', metadataPrefix: 'oai_dc' })).body).toContain('idDoesNotExist');
  });
  it('khoảng thời gian không có bản ghi', async () => {
    expect((await call({ verb: 'ListRecords', metadataPrefix: 'oai_dc', from: '2030-01-01' })).body).toContain('noRecordsMatch');
  });
});
