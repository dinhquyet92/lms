import { afterEach, describe, expect, it } from 'vitest';
import { escapeSolr, fileLink, fromRestMetadata, handleFrom, itemLink, libraryConfig, parseWellKnown, setDiscovered, parseListRecords, yearOf } from './dspace.js';

const UI = 'https://thuvien.truong.edu.vn';
const page = (records: string, token = '') => `<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><responseDate>2026-12-22T00:00:00Z</responseDate>
<ListRecords>${records}${token}</ListRecords></OAI-PMH>`;
const rec = (id: string, dc: string, extra = '') => `<record><header${extra}><identifier>${id}</identifier><datestamp>2026-12-20T10:00:00Z</datestamp></header>
<metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/">${dc}</oai_dc:dc></metadata></record>`;

describe('thư viện số DSpace', () => {
  afterEach(() => { for (const k of ['LIBRARY_DSPACE_URL', 'LIBRARY_MODE', 'LIBRARY_OAI_URL', 'LIBRARY_DSPACE_SCOPE']) delete process.env[k]; });

  it('cấu hình: tắt khi chưa đặt địa chỉ, oai lấy địa chỉ mặc định, bỏ phạm vi không phải UUID', () => {
    expect(libraryConfig()).toBeNull();
    process.env.LIBRARY_DSPACE_URL = 'http://dspace:8080/server/';
    process.env.LIBRARY_DSPACE_SCOPE = 'abc';
    const c = libraryConfig()!;
    expect(c.mode).toBe('rest');
    expect(c.base).toBe('http://dspace:8080/server');
    expect(c.oai).toBe('http://dspace:8080/server/oai/request');
    expect(c.scope).toBeNull();
    delete process.env.LIBRARY_DSPACE_URL;
    process.env.LIBRARY_MODE = 'oai';
    expect(libraryConfig()).toBeNull();
    process.env.LIBRARY_OAI_URL = 'http://dlib.truong.edu.vn/oai/request';
    expect(libraryConfig()!.oai).toBe('http://dlib.truong.edu.vn/oai/request');
  });

  it('thoát ký tự đặc biệt của Solr trong từ khóa', () => {
    expect(escapeSolr('c++ (cơ bản): "SQL"')).toBe('c\\+\\+ \\(cơ bản\\)\\: \\"SQL\\"');
    expect(escapeSolr('a && b || c/d')).toBe('a \\&& b \\|| c\\/d');
  });

  it('đọc Dublin Core của DSpace 7+', () => {
    const it0 = fromRestMetadata({
      uuid: '39076f94-c335-47e2-b8e2-5974191f65f9', handle: '123456789/4', name: 'Giáo trình Cơ sở dữ liệu',
      metadata: {
        'dc.contributor.author': [{ value: 'Nguyễn Văn An' }, { value: 'Trần Thị Bình' }, { value: 'Nguyễn Văn An' }],
        'dc.date.issued': [{ value: '2024-05' }], 'dc.type': [{ value: 'Giáo trình' }], 'dc.subject': [{ value: 'SQL' }],
        'dc.description.abstract': [{ value: '  Mô hình   quan hệ\u0007 ' }],
      },
    });
    expect(it0).toMatchObject({ title: 'Giáo trình Cơ sở dữ liệu', authors: ['Nguyễn Văn An', 'Trần Thị Bình'], year: '2024', itemType: 'Giáo trình', subjects: ['SQL'], abstract: 'Mô hình quan hệ', handle: '123456789/4' });
    expect(fromRestMetadata({ uuid: 'x', handle: 'javascript:alert(1)', metadata: {} }).handle).toBeNull();
    expect(yearOf('05/1998')).toBe('1998');
    expect(yearOf('không rõ')).toBeNull();
  });

  it('đọc trang OAI-PMH: bản ghi, bản ghi đã xóa, resumptionToken, chỉ nhận địa chỉ trên đúng máy thư viện', () => {
    const body = page(
      rec('oai:thuvien:123456789/4', '<dc:title>Giáo trình &amp; bài tập</dc:title><dc:creator>Nguyễn Văn An</dc:creator><dc:date>2026-12-20T10:00:00Z</dc:date><dc:date>2019</dc:date><dc:identifier>http://evil.example/phish</dc:identifier><dc:identifier>https://thuvien.truong.edu.vn/handle/123456789/4</dc:identifier><dc:type>Giáo trình</dc:type>')
      + rec('oai:thuvien:123456789/9', '<dc:title>Chỉ một</dc:title><dc:identifier>http://evil.example/handle/123456789/9</dc:identifier>')
      + rec('oai:thuvien:123456789/8', '', ' status="deleted"'),
      '<resumptionToken completeListSize="250" cursor="0">oai_dc////100</resumptionToken>');
    const r = parseListRecords(body, UI);
    expect(r.token).toBe('oai_dc////100');
    expect(r.records).toHaveLength(3);
    expect(r.records[0]).toMatchObject({ identifier: 'oai:thuvien:123456789/4', handle: '123456789/4', title: 'Giáo trình & bài tập', authors: ['Nguyễn Văn An'], year: '2019', itemUrl: 'https://thuvien.truong.edu.vn/handle/123456789/4', deleted: false });
    expect(r.records[1].itemUrl).toBe(`${UI}/handle/123456789/9`);
    expect(r.records[2].deleted).toBe(true);
    expect(parseListRecords(page(rec('oai:x:1/2', '<dc:title>T</dc:title>')), UI).token).toBeNull();
  });

  it('OAI-PMH: noRecordsMatch là không có gì mới, lỗi khác thì báo', () => {
    expect(parseListRecords('<OAI-PMH><error code="noRecordsMatch">none</error></OAI-PMH>', UI)).toEqual({ records: [], token: null, error: null });
    expect(() => parseListRecords('<OAI-PMH><error code="badArgument">x</error></OAI-PMH>', UI)).toThrow(/badArgument/);
    expect(() => parseListRecords('<html>trang lỗi</html>', UI)).toThrow(/OAI-PMH/);
  });

  it('handle từ định danh OAI hoặc địa chỉ /handle/', () => {
    expect(handleFrom('oai:dlib.vn:123456789/77', [])).toBe('123456789/77');
    expect(handleFrom('oai:dlib.vn:item-77', ['http://dlib.vn/jspui/handle/10.123/456'])).toBe('10.123/456');
    expect(handleFrom('oai:dlib.vn:item-77', [])).toBeNull();
  });

  it('liên kết cho trình duyệt dựng từ địa chỉ đã cấu hình và mã đã kiểm tra', () => {
    const urls = { ui: UI, server: 'https://thuvien.truong.edu.vn/server' };
    const id = '5e77b3bb-4a82-47d3-b565-c9d529345a68';
    expect(fileLink(urls, { id, open: true })).toBe(`${urls.server}/api/core/bitstreams/${id}/content`);
    expect(fileLink(urls, { id, open: false })).toBe(`${UI}/bitstreams/${id}/download`);
    expect(fileLink(urls, { id: '../../x', open: true })).toBeNull();
    expect(itemLink(UI, { source: 'rest', itemId: id, handle: '123456789/4' })).toBe(`${UI}/handle/123456789/4`);
    expect(itemLink(UI, { source: 'rest', itemId: id, handle: null })).toBe(`${UI}/items/${id}`);
    expect(itemLink(UI, { source: 'oai', itemId: 'oai:x:y', handle: null })).toBeNull();
    expect(itemLink(null, { source: 'rest', itemId: id, handle: '123456789/4' })).toBeNull();
  });
});

describe('/.well-known/unilib', () => {
  // Thân thật do UniLib trả (apps/api/src/modules/integration/integration.module.ts) khi trường đã mở kho
  const body = {
    name: 'UniLib', version: '1.0', tenant: 'truong-a',
    interfaces: {
      api: { version: 'v1', path: '/v1' }, search: { path: '/v1/search', params: ['q'] },
      dspace: { version: '7', path: '/server/api', url: 'https://kho.truong.example/server/api' },
      oai: { version: '2.0', path: '/server/oai/request', url: 'https://kho.truong.example/server/oai/request', metadataPrefixes: ['oai_dc'] },
    },
  };
  afterEach(() => { setDiscovered(null); delete process.env.LIBRARY_UNILIB_URL; delete process.env.LIBRARY_DSPACE_URL; delete process.env.LIBRARY_OAI_URL; });

  it('đọc địa chỉ REST và OAI từ thân thật', () => {
    expect(parseWellKnown(body)).toEqual({ base: 'https://kho.truong.example/server', oai: 'https://kho.truong.example/server/oai/request', name: 'UniLib' });
  });
  it('trường chưa mở kho (không có dspace) hoặc không phải UniLib thì bỏ qua', () => {
    expect(parseWellKnown({ ...body, interfaces: { api: body.interfaces.api } })).toBeNull();
    expect(parseWellKnown({ ...body, name: 'Khác' })).toBeNull();
    expect(parseWellKnown({ ...body, interfaces: { dspace: { url: 'javascript:alert(1)/api' } } })).toBeNull();
    expect(parseWellKnown(null)).toBeNull();
  });
  it('libraryConfig dùng địa chỉ đã phát hiện, biến đặt tay thắng', () => {
    expect(libraryConfig()).toBeNull();
    process.env.LIBRARY_UNILIB_URL = 'https://thuvien.truong.example';
    expect(libraryConfig()).toBeNull(); // chưa phát hiện được
    setDiscovered(parseWellKnown(body));
    expect(libraryConfig()?.base).toBe('https://kho.truong.example/server');
    expect(libraryConfig()?.oai).toBe('https://kho.truong.example/server/oai/request');
    process.env.LIBRARY_DSPACE_URL = 'http://dspace.noibo:8080/server';
    expect(libraryConfig()?.base).toBe('http://dspace.noibo:8080/server');
    expect(libraryConfig()?.oai).toBe('http://dspace.noibo:8080/server/oai/request');
  });
});
