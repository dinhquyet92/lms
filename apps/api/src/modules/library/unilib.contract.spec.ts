import { readFile, rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restItem, restSearch, libraryConfig } from './dspace.js';
import { LibraryService } from './library.service.js';

/**
 * Hợp đồng với UniLib (UniLib docs/08-tuong-thich-dspace.md mục 8.3): các thân dưới đây chép đúng ví dụ trong tài liệu hợp đồng.
 * UniLib đổi định dạng thì bài này hỏng trước khi giảng viên thấy lỗi. Chưa phải thử với UniLib chạy thật.
 */
const ID = '019b45c2-7f10-7c3e-9a51-2f6f0f4f8a11';
const BS = '019b45c2-7f10-7c3e-9a51-2f6f0f4f8a22';
const searchBody = {
  _embedded: { searchResult: { page: { number: 0, size: 10, totalPages: 1, totalElements: 1 }, _embedded: { objects: [{ _embedded: { indexableObject: {
    uuid: ID, handle: '20.500.99999/1024', name: 'Tối ưu hoá mạng cảm biến không dây', type: 'item', withdrawn: false,
    metadata: {
      'dc.title': [{ value: 'Tối ưu hoá mạng cảm biến không dây', language: 'vi', place: 0 }],
      'dc.contributor.author': [{ value: 'Nguyễn Văn A', language: null, place: 0 }],
      'dc.date.issued': [{ value: '2025', language: null, place: 0 }],
    },
  } } }] } } },
};
const itemBody = {
  ...searchBody._embedded.searchResult._embedded.objects[0]._embedded.indexableObject,
  _embedded: { bundles: { _embedded: { bundles: [{ name: 'ORIGINAL', _embedded: { bitstreams: { _embedded: { bitstreams: [{ uuid: BS, name: 'goi-hoc-lieu.zip', sizeBytes: 12 }] } } } }] } } },
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

describe('hợp đồng DSpace của UniLib', () => {
  let urls: string[] = [];
  let downloadable = 1;
  beforeEach(() => {
    process.env.LIBRARY_DSPACE_URL = 'https://kho.test/server';
    urls = []; downloadable = 1;
    vi.stubGlobal('fetch', async (raw: string | URL) => {
      const u = String(raw); urls.push(u);
      if (u.includes('/api/discover/search/objects')) return json(searchBody);
      if (u.includes(`/api/core/items/${ID}`)) return json(itemBody);
      if (u.includes('/api/authz/authorizations/search/object')) return json({ page: { totalElements: downloadable } });
      if (u.includes(`/api/core/bitstreams/${BS}/content`)) return new Response(new Uint8Array([80, 75, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0]), { status: 200 });
      return new Response('{}', { status: 404 });
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.LIBRARY_DSPACE_URL; });

  it('đọc kết quả tìm kiếm', async () => {
    const r = await restSearch(libraryConfig()!, { q: 'cảm biến', page: 0, size: 10, withFiles: true });
    expect(r.total).toBe(1);
    expect(r.items[0]).toMatchObject({ itemId: ID, handle: '20.500.99999/1024', title: 'Tối ưu hoá mạng cảm biến không dây', authors: ['Nguyễn Văn A'], year: '2025' });
  });
  it('đọc tài liệu kèm tệp và quyền tải', async () => {
    const it = (await restItem(libraryConfig()!, ID))!;
    expect(it.access).toBe('OPEN');
    expect(it.files).toEqual([expect.objectContaining({ id: BS, name: 'goi-hoc-lieu.zip', open: true, mime: 'application/zip' })]);
    downloadable = 0;
    expect((await restItem(libraryConfig()!, ID))!.access).toBe('RESTRICTED');
  });
  it('nhập gói: tải đúng tệp .zip mở, chặn khi tệp hạn chế hoặc quá lớn', async () => {
    const svc = new LibraryService({} as any);
    const dl = await svc.downloadPackage(ID, 1024);
    expect(dl.name).toBe('goi-hoc-lieu.zip');
    expect((await readFile(dl.path)).length).toBe(12);
    await rm(dl.path, { force: true });
    expect(urls.some((u) => u.endsWith(`/api/core/bitstreams/${BS}/content`))).toBe(true);
    await expect(svc.downloadPackage(ID, 5)).rejects.toThrow(/giới hạn/);
    downloadable = 0;
    await expect(svc.downloadPackage(ID, 1024)).rejects.toThrow(/không mở công khai/);
  });
});

describe('nhận webhook readinglist.updated', () => {
  function fakePrisma() {
    const events = new Set<string>(); let sug: any = null;
    const tx = {
      libraryWebhookEvent: { createMany: async ({ data }: any) => { const n = events.has(data[0].id) ? 0 : 1; events.add(data[0].id); return { count: n }; }, deleteMany: async () => ({ count: 0 }) },
      readingListSuggestion: {
        findUnique: async () => sug,
        upsert: async ({ create, update }: any) => (sug = sug ? { ...sug, ...update } : { status: 'OPEN', ...create }),
      },
    };
    return { get sug() { return sug; }, set sug(v: any) { sug = v; }, $transaction: async (fn: any) => fn(tx) };
  }
  const ev = (id: string, time: string, ids: string[]) => ({ id, type: 'vn.edu.unilib.readinglist.updated.v1', time: new Date(time), data: { courseCode: 'CS101', instanceIds: ids } });

  it('ghi gợi ý, bỏ sự kiện trùng id và sự kiện cũ hơn, mở lại khi danh mục đổi', async () => {
    const p = fakePrisma(); const svc = new LibraryService(p as any);
    expect((await svc.receiveEvent(ev('e1', '2026-12-25T02:00:00Z', ['a', 'b']))).status).toBe('applied');
    expect(p.sug.instanceIds).toEqual(['a', 'b']);
    expect((await svc.receiveEvent(ev('e1', '2026-12-25T02:00:00Z', ['a', 'b']))).status).toBe('duplicate');
    expect((await svc.receiveEvent(ev('e0', '2026-12-25T01:00:00Z', ['z']))).status).toBe('stale');
    expect(p.sug.instanceIds).toEqual(['a', 'b']);
    p.sug.status = 'DISMISSED';
    await svc.receiveEvent(ev('e2', '2026-12-25T03:00:00Z', ['a', 'b']));
    expect(p.sug.status).toBe('DISMISSED'); // cùng danh mục: giữ trạng thái đã bỏ qua
    await svc.receiveEvent(ev('e3', '2026-12-25T04:00:00Z', ['a', 'b', 'c']));
    expect(p.sug.status).toBe('OPEN');
  });
  it('bỏ qua ping, loại sự kiện khác và dữ liệu thiếu', async () => {
    const svc = new LibraryService(fakePrisma() as any);
    expect((await svc.receiveEvent({ id: 'p', type: 'vn.edu.unilib.webhook.ping.v1', time: new Date(), data: {} })).status).toBe('ignored');
    expect((await svc.receiveEvent({ id: 'q', type: 'vn.edu.unilib.loan.created.v1', time: new Date(), data: {} })).status).toBe('ignored');
    expect((await svc.receiveEvent({ id: 'r', type: 'vn.edu.unilib.readinglist.updated.v1', time: new Date(), data: { courseCode: '' } })).status).toBe('ignored');
  });
});
