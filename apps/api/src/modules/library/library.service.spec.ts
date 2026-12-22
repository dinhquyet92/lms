import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryService } from './library.service.js';

/** CSDL giả trong bộ nhớ: chỉ các bảng thu thập OAI-PMH dùng. */
function fakePrisma() {
  let sync: any = null;
  const recs = new Map<string, any>();
  return {
    recs, get sync() { return sync; }, set sync(v: any) { sync = v; },
    librarySync: {
      findUnique: async () => sync,
      upsert: async ({ update, create }: any) => (sync = sync ? { ...sync, ...update } : { lastFrom: null, resumeToken: null, passFrom: null, passMax: null, ...create }),
      update: async ({ data }: any) => (sync = { ...sync, ...data }),
    },
    libraryRecord: {
      upsert: async ({ where, update, create }: any) => recs.set(where.identifier, recs.has(where.identifier) ? { ...recs.get(where.identifier), ...update } : create),
      count: async () => [...recs.values()].filter((r) => !r.deleted).length,
    },
  };
}

const rec = (n: number, day: number) => `<record><header><identifier>oai:thu:123456789/${n}</identifier><datestamp>2026-12-${String(day).padStart(2, '0')}T08:00:00Z</datestamp></header>
<metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Tài liệu ${n}</dc:title></oai_dc:dc></metadata></record>`;
const page = (body: string) => `<?xml version="1.0"?><OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">${body}</OAI-PMH>`;

describe('thu thập OAI-PMH nhiều lần chạy (resumptionToken)', () => {
  let calls: URL[] = [];
  let fail: ((u: URL) => Response | null) | null = null;
  beforeEach(() => {
    process.env.LIBRARY_MODE = 'oai';
    process.env.LIBRARY_OAI_URL = 'http://oai.test/oai';
    process.env.LIBRARY_DSPACE_UI_URL = 'http://thu.test';
    calls = []; fail = null;
    // 5 trang, mỗi trang 2 bản ghi; token t1..t4
    vi.stubGlobal('fetch', async (raw: string | URL) => {
      const u = new URL(String(raw));
      calls.push(u);
      const f = fail?.(u); if (f) return f;
      const tok = u.searchParams.get('resumptionToken');
      if (tok === 'het-han') return new Response(page('<error code="badResumptionToken">expired</error>'));
      const i = tok ? Number(tok.slice(1)) : 0;
      const next = i < 4 ? `<resumptionToken>t${i + 1}</resumptionToken>` : '<resumptionToken/>';
      return new Response(page(`<ListRecords>${rec(i * 2 + 1, 10 + i)}${rec(i * 2 + 2, 10 + i)}${next}</ListRecords>`));
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); for (const k of ['LIBRARY_MODE', 'LIBRARY_OAI_URL', 'LIBRARY_DSPACE_UI_URL']) delete process.env[k]; });

  it('mỗi lần chạy đọc tối đa số trang cho phép rồi đọc tiếp đúng chỗ dở, mốc chỉ tiến khi đọc hết', async () => {
    const db = fakePrisma();
    const lib = new LibraryService(db as any);
    expect(await lib.harvest({ maxPages: 2 })).toEqual({ harvested: 4, pages: 2, more: true });
    expect(db.sync.resumeToken).toBe('t2');
    expect(db.sync.lastFrom).toBeNull();
    expect(await lib.harvest({ maxPages: 2 })).toEqual({ harvested: 4, pages: 2, more: true });
    expect(calls[2].searchParams.get('resumptionToken')).toBe('t2');
    expect(calls[2].searchParams.get('metadataPrefix')).toBeNull();
    expect(await lib.harvest({ maxPages: 2 })).toEqual({ harvested: 2, pages: 1, more: false });
    expect(db.recs.size).toBe(10);
    expect(db.sync.resumeToken).toBeNull();
    expect(db.sync.lastFrom.toISOString()).toBe('2026-12-14T08:00:00.000Z');
    // Lần sau: lấy phần mới từ mốc lùi 1 ngày
    await lib.harvest({ maxPages: 1 });
    expect(calls.at(-1)!.searchParams.get('from')).toBe('2026-12-13T08:00:00Z');
  });

  it('token hết hạn ở thư viện: đọc lại lượt dở từ mốc from của lượt đó', async () => {
    const db = fakePrisma();
    db.sync = { id: 'dspace', lastFrom: new Date('2026-12-05T00:00:00Z'), resumeToken: 'het-han', passFrom: new Date('2026-12-04T00:00:00Z'), passMax: null };
    const r = await new LibraryService(db as any).harvest({ maxPages: 10 });
    expect(r.more).toBe(false);
    expect(calls[1].searchParams.get('metadataPrefix')).toBe('oai_dc');
    expect(calls[1].searchParams.get('from')).toBe('2026-12-04T00:00:00Z');
    expect(db.recs.size).toBe(10);
  });

  it('lỗi giữa chừng: giữ token của trang đã đọc, lần sau đọc tiếp, không lùi mốc', async () => {
    const db = fakePrisma();
    const lib = new LibraryService(db as any);
    fail = (u) => (u.searchParams.get('resumptionToken') === 't2' ? new Response('lỗi', { status: 500 }) : null);
    await expect(lib.harvest({ maxPages: 10 })).rejects.toThrow();
    expect(db.sync.resumeToken).toBe('t2');
    expect(db.sync.lastFrom).toBeNull();
    expect(db.sync.lastError).toMatch(/500/);
    fail = null;
    expect(await lib.harvest({ maxPages: 10 })).toEqual({ harvested: 6, pages: 3, more: false });
    expect(db.recs.size).toBe(10);
    expect(db.sync.lastError).toBeNull();
  });
});
