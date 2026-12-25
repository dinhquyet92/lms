import { XMLParser } from 'fast-xml-parser';

/**
 * Kết nối thư viện số DSpace.
 *
 * - rest (mặc định): DSpace 7, 8, 9 qua REST API (/server/api). Tìm bằng Discovery, đọc Dublin Core,
 *   hỏi thư viện xem người chưa đăng nhập có tải được từng tệp không (tính năng canDownload), nên
 *   tài liệu hạn chế, nhúng thời hạn (embargo) đều theo đúng quyền đặt ở thư viện.
 * - oai: DSpace 5, 6 (hoặc thư viện chỉ mở OAI-PMH). Worker thu thập oai_dc về bảng LibraryRecord,
 *   giảng viên tìm trên bản sao này; không biết quyền tải từng tệp nên học viên mở trang tài liệu trên thư viện.
 *
 * Địa chỉ thư viện do người quản trị máy chủ đặt trong biến môi trường (không phải người dùng nhập), nên cho phép
 * http và địa chỉ mạng nội bộ (thư viện trường thường nằm trong mạng nội bộ). Không đi theo chuyển hướng.
 * Trình duyệt học viên chỉ nhận liên kết dựng từ địa chỉ đã cấu hình và mã UUID/handle đã kiểm tra.
 */

export type LibraryMode = 'rest' | 'oai';
export interface LibraryConfig {
  mode: LibraryMode;
  /** Địa chỉ REST của DSpace mà máy chủ LMS gọi tới, ví dụ http://dspace:8080/server */
  base: string | null;
  /** Địa chỉ trình duyệt mở được: máy chủ REST công khai và giao diện thư viện */
  publicServer: string | null;
  ui: string | null;
  oai: string | null;
  oaiSet: string | null;
  scope: string | null;
  name: string | null;
  refreshHours: number;
}

const strip = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '') || null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE = /^\d+(\.\d+)*\/[\w.\-]+$/;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);
export const isHandle = (s: unknown): s is string => typeof s === 'string' && HANDLE.test(s);

/**
 * Địa chỉ lấy từ `GET <LIBRARY_UNILIB_URL>/.well-known/unilib` của UniLib: đỡ phải gõ tay `/server` và địa chỉ OAI.
 * Biến môi trường LIBRARY_* đặt tay luôn thắng. Nạp bất đồng bộ nên `libraryConfig()` vẫn là hàm đồng bộ.
 */
export interface Discovered { base: string | null; oai: string | null; name: string | null; at: number }
let discovered: Discovered | null = null;

const httpUrl = (x: unknown) => (typeof x === 'string' && /^https?:\/\/[^\s]+$/.test(x) ? x.replace(/\/+$/, '') : null);

/** Đọc thân /.well-known/unilib. Chỉ nhận giao diện DSpace (UniLib chỉ báo khi trường đã mở kho). */
export function parseWellKnown(d: any): Omit<Discovered, 'at'> | null {
  if (!d || typeof d !== 'object' || d.name !== 'UniLib' || !d.interfaces || typeof d.interfaces !== 'object') return null;
  const api = httpUrl(d.interfaces.dspace?.url);
  if (!api || !/\/api$/.test(api)) return null;
  return { base: api.replace(/\/api$/, ''), oai: httpUrl(d.interfaces.oai?.url), name: typeof d.name === 'string' ? d.name : null };
}

export function setDiscovered(v: Omit<Discovered, 'at'> | null) { discovered = v ? { ...v, at: Date.now() } : null; }

/** Gọi lại well-known khi đã quá 5 phút (hoặc fresh). Không ném lỗi: thất bại thì giữ kết quả cũ. Trả true nếu có cấu hình dùng được. */
export async function discoverLibrary(fresh = false): Promise<boolean> {
  const origin = strip(process.env.LIBRARY_UNILIB_URL);
  if (!origin) return false;
  if (!fresh && discovered && Date.now() - discovered.at < 300_000) return true;
  try {
    const r = await get(`${origin}/.well-known/unilib`);
    if (!r.ok) return !!discovered;
    const v = parseWellKnown(await r.json());
    if (!v) return !!discovered;
    setDiscovered(v);
    return true;
  } catch { return !!discovered; }
}

/** null khi chưa cấu hình thư viện. */
export function libraryConfig(): LibraryConfig | null {
  const base = strip(process.env.LIBRARY_DSPACE_URL) ?? (strip(process.env.LIBRARY_UNILIB_URL) ? discovered?.base ?? null : null);
  const mode: LibraryMode = process.env.LIBRARY_MODE === 'oai' ? 'oai' : 'rest';
  const oai = strip(process.env.LIBRARY_OAI_URL) ?? (strip(process.env.LIBRARY_DSPACE_URL) ? `${base}/oai/request` : discovered?.oai ?? (base ? `${base}/oai/request` : null));
  if (mode === 'rest' && !base) return null;
  if (mode === 'oai' && !oai) return null;
  const scope = strip(process.env.LIBRARY_DSPACE_SCOPE);
  return {
    mode, base, oai,
    publicServer: strip(process.env.LIBRARY_DSPACE_PUBLIC_URL),
    ui: strip(process.env.LIBRARY_DSPACE_UI_URL),
    oaiSet: strip(process.env.LIBRARY_OAI_SET),
    scope: scope && isUuid(scope) ? scope : null,
    name: (process.env.LIBRARY_NAME ?? '').trim() || null,
    refreshHours: Math.max(1, Number(process.env.LIBRARY_REFRESH_HOURS ?? 24) || 24),
  };
}

export class LibraryError extends Error {
  /** code: mã lỗi OAI-PMH (badResumptionToken...) khi có */
  constructor(message: string, public status = 502, public code: string | null = null) { super(message); }
}

async function get(url: string, accept = 'application/json', headers: Record<string, string> = {}) {
  try {
    return await fetch(url, { headers: { accept, 'user-agent': 'LMS-DSpace/1.0', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(Number(process.env.LIBRARY_TIMEOUT_MS ?? 10_000)) });
  } catch (e: any) {
    throw new LibraryError(e?.name === 'TimeoutError' ? 'Thư viện số không trả lời kịp, thử lại sau' : 'Không kết nối được thư viện số');
  }
}
async function getJson(url: string) {
  const r = await get(url);
  if (r.status === 404) return null;
  if (r.status === 401 || r.status === 403) throw new LibraryError('Tài liệu không công khai trên thư viện', 403);
  if (!r.ok) throw new LibraryError(`Thư viện số báo lỗi ${r.status}`);
  try { return await r.json(); } catch { throw new LibraryError('Thư viện số trả dữ liệu không đọc được'); }
}

// ─── Thông tin máy chủ ───

export interface RootInfo { name: string | null; version: string | null; ui: string | null; server: string | null }
let rootCache: { at: number; base: string; info: RootInfo } | null = null;

/** Trang gốc /api của DSpace 7+: tên, phiên bản, địa chỉ giao diện. Giữ 10 phút. */
export async function rootInfo(cfg: LibraryConfig, fresh = false): Promise<RootInfo> {
  if (cfg.mode !== 'rest' || !cfg.base) return { name: cfg.name, version: null, ui: cfg.ui, server: null };
  if (!fresh && rootCache && rootCache.base === cfg.base && Date.now() - rootCache.at < 600_000) return rootCache.info;
  const d = await getJson(`${cfg.base}/api`);
  if (!d || typeof d !== 'object') throw new LibraryError('Địa chỉ LIBRARY_DSPACE_URL không phải máy chủ REST của DSpace 7 trở lên (thiếu /api)');
  const url = (x: unknown) => (typeof x === 'string' && /^https?:\/\//.test(x) ? x.replace(/\/+$/, '') : null);
  const info = { name: typeof d.dspaceName === 'string' ? d.dspaceName : null, version: typeof d.dspaceVersion === 'string' ? d.dspaceVersion : null, ui: url(d.dspaceUI), server: url(d.dspaceServer) };
  rootCache = { at: Date.now(), base: cfg.base, info };
  return info;
}

/** Địa chỉ trình duyệt dùng: biến môi trường trước, rồi tới địa chỉ DSpace tự báo. */
export async function publicUrls(cfg: LibraryConfig) {
  const r = cfg.mode === 'rest' ? await rootInfo(cfg).catch(() => null) : null;
  return { ui: cfg.ui ?? r?.ui ?? null, server: cfg.publicServer ?? r?.server ?? cfg.base };
}

// ─── Dublin Core ───

export interface LibFile { id: string; name: string; mime: string | null; sizeBytes: number; open: boolean }
export interface LibItem {
  source: LibraryMode; itemId: string; handle: string | null; title: string; authors: string[]; year: string | null;
  itemType: string | null; publisher: string | null; abstract: string; subjects: string[]; language: string | null;
  access: 'OPEN' | 'RESTRICTED' | 'METADATA_ONLY' | 'UNKNOWN'; files: LibFile[]; withdrawn?: boolean;
}

const clean = (s: unknown, max = 500) => (typeof s === 'string' ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const uniq = (a: string[], n: number, max = 200) => [...new Set(a.map((x) => clean(x, max)).filter(Boolean))].slice(0, n);
/** Năm từ dc.date.issued: "2024", "2024-05-01", "05/2024"... */
export const yearOf = (s: unknown) => { const m = /(1[5-9]\d\d|2\d\d\d)/.exec(typeof s === 'string' ? s : ''); return m ? m[1] : null; };

/** Đọc trường Dublin Core của tài liệu DSpace 7+ (metadata: { "dc.title": [{ value }] }). */
export function fromRestMetadata(o: any): Omit<LibItem, 'access' | 'files'> {
  const md = o?.metadata ?? {};
  const all = (...keys: string[]) => keys.flatMap((k) => (Array.isArray(md[k]) ? md[k].map((v: any) => v?.value).filter((v: any) => typeof v === 'string') : []));
  const first = (...keys: string[]) => all(...keys)[0] ?? null;
  return {
    source: 'rest', itemId: String(o?.uuid ?? o?.id ?? ''), handle: isHandle(o?.handle) ? o.handle : null,
    title: clean(o?.name || first('dc.title'), 500) || '(Không có nhan đề)',
    authors: uniq(all('dc.contributor.author', 'dc.creator', 'dc.contributor'), 12),
    year: yearOf(first('dc.date.issued', 'dc.date.created', 'dc.date')),
    itemType: clean(first('dc.type'), 100) || null,
    publisher: clean(first('dc.publisher'), 200) || null,
    abstract: clean(first('dc.description.abstract', 'dc.description'), 1500),
    subjects: uniq(all('dc.subject', 'dc.subject.other', 'dc.subject.ddc', 'dc.subject.lcsh'), 12, 100),
    language: clean(first('dc.language.iso', 'dc.language'), 20) || null,
    withdrawn: o?.withdrawn === true,
  };
}

// ─── REST (DSpace 7+) ───

/** Thoát ký tự đặc biệt của Solr để từ khóa người dùng gõ (c++, "a:b", dấu ngoặc) không làm hỏng truy vấn. */
export const escapeSolr = (q: string) => q.replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');

export interface SearchOpts { q: string; page: number; size: number; withFiles?: boolean }
export async function restSearch(cfg: LibraryConfig, o: SearchOpts) {
  const p = new URLSearchParams({ dsoType: 'ITEM', page: String(o.page), size: String(o.size) });
  const q = o.q.trim();
  if (q) p.set('query', escapeSolr(q));
  if (cfg.scope) p.set('scope', cfg.scope);
  if (o.withFiles) p.append('f.has_content_in_original_bundle', 'true,equals');
  const d = await getJson(`${cfg.base}/api/discover/search/objects?${p}`);
  const sr = d?._embedded?.searchResult;
  const objs: any[] = sr?._embedded?.objects ?? [];
  return {
    total: Number(sr?.page?.totalElements ?? 0), page: o.page, size: o.size,
    items: objs.map((x) => x?._embedded?.indexableObject).filter((x) => isUuid(x?.uuid)).map(fromRestMetadata),
  };
}

/** Người chưa đăng nhập thư viện có tải được tệp không: hỏi tính năng canDownload; máy cũ không có thì thử đọc 1 byte. */
async function anonymousCanDownload(cfg: LibraryConfig, bs: any): Promise<boolean> {
  const self = typeof bs?._links?.self?.href === 'string' ? bs._links.self.href : `${cfg.base}/api/core/bitstreams/${bs.uuid}`;
  try {
    const d = await getJson(`${cfg.base}/api/authz/authorizations/search/object?${new URLSearchParams({ uri: self, feature: 'canDownload' })}`);
    if (d && typeof d.page?.totalElements === 'number') return d.page.totalElements > 0;
  } catch { /* thử cách khác */ }
  const r = await get(`${cfg.base}/api/core/bitstreams/${bs.uuid}/content`, '*/*', { range: 'bytes=0-0' });
  await r.body?.cancel().catch(() => {});
  return r.status === 200 || r.status === 206;
}

/** Đọc một tài liệu theo UUID kèm tệp trong gói ORIGINAL và quyền tải. null: không có hoặc không công khai. */
export async function restItem(cfg: LibraryConfig, uuid: string): Promise<LibItem | null> {
  if (!isUuid(uuid)) return null;
  let d: any;
  try { d = await getJson(`${cfg.base}/api/core/items/${uuid}?embed=bundles/bitstreams`); }
  catch (e) { if (e instanceof LibraryError && e.status === 403) return null; throw e; }
  if (!d || !isUuid(d.uuid)) return null;
  const base = fromRestMetadata(d);
  const bundles: any[] = d?._embedded?.bundles?._embedded?.bundles ?? [];
  const orig = bundles.find((b) => b?.name === 'ORIGINAL');
  const bss: any[] = (orig?._embedded?.bitstreams?._embedded?.bitstreams ?? []).filter((b: any) => isUuid(b?.uuid)).slice(0, 20);
  const files: LibFile[] = [];
  for (const b of bss) {
    files.push({
      id: b.uuid, name: clean(b.name, 255) || 'tệp', mime: null, sizeBytes: Number(b.sizeBytes ?? 0) || 0,
      open: await anonymousCanDownload(cfg, b),
    });
  }
  // Định dạng (MIME) nằm ở liên kết riêng; đoán theo phần mở rộng để khỏi gọi thêm cho mỗi tệp
  for (const f of files) f.mime = mimeOf(f.name);
  const access = !files.length ? 'METADATA_ONLY' : files.some((f) => f.open) ? 'OPEN' : 'RESTRICTED';
  return { ...base, access, files };
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf', epub: 'application/epub+zip', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', txt: 'text/plain', zip: 'application/zip',
};
export const mimeOf = (name: string) => MIME[(/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()] ?? null;

// ─── OAI-PMH (DSpace 5, 6) ───

const xml = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, textNodeName: '#text', parseTagValue: false, trimValues: true,
  isArray: (name) => ['record', 'title', 'creator', 'contributor', 'subject', 'description', 'date', 'type', 'identifier', 'language', 'format', 'publisher'].includes(name),
  processEntities: true, htmlEntities: true,
});
const txt = (v: any): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => (typeof x === 'object' ? x?.['#text'] ?? '' : String(x))).filter((x) => typeof x === 'string' && x.trim());

export interface OaiRecord {
  identifier: string; handle: string | null; title: string; authors: string[]; year: string | null; itemType: string | null; publisher: string | null;
  abstract: string; subjects: string[]; language: string | null; formats: string[]; itemUrl: string | null; datestamp: Date; deleted: boolean;
}

/** Handle từ định danh OAI (oai:may:123456789/4) hoặc địa chỉ .../handle/123456789/4 */
export function handleFrom(identifier: string, urls: string[]): string | null {
  const m = /:(\d+(?:\.\d+)*\/[\w.\-]+)$/.exec(identifier);
  if (m && isHandle(m[1])) return m[1];
  for (const u of urls) { const h = /\/handle\/(\d+(?:\.\d+)*\/[\w.\-]+)/.exec(u); if (h && isHandle(h[1])) return h[1]; }
  return null;
}

/** Đọc một trang ListRecords. Trả bản ghi, resumptionToken, hoặc noRecordsMatch. */
export function parseListRecords(body: string, ui: string | null): { records: OaiRecord[]; token: string | null; error: string | null } {
  const d = xml.parse(body)?.['OAI-PMH'];
  if (!d) throw new LibraryError('Địa chỉ OAI-PMH không trả về tài liệu OAI-PMH');
  if (d.error) {
    const code = typeof d.error === 'object' ? d.error['@code'] : null;
    if (code === 'noRecordsMatch') return { records: [], token: null, error: null };
    throw new LibraryError(`OAI-PMH báo lỗi ${code ?? ''}`.trim(), 502, typeof code === 'string' ? code : null);
  }
  const lr = d.ListRecords ?? {};
  const records: OaiRecord[] = [];
  for (const r of lr.record ?? []) {
    const h = r.header ?? {};
    const identifier = clean(typeof h.identifier === 'object' ? txt(h.identifier)[0] : h.identifier, 300);
    if (!identifier) continue;
    const deleted = h['@status'] === 'deleted';
    const ds = new Date(typeof h.datestamp === 'string' ? h.datestamp : Date.now());
    const dc = r.metadata?.dc ?? {};
    const ids = txt(dc.identifier);
    const handle = handleFrom(identifier, ids);
    // Chỉ nhận địa chỉ tài liệu trên đúng máy giao diện đã cấu hình; không thì dựng từ handle
    let uiHost: string | null = null;
    try { uiHost = ui ? new URL(ui).host : null; } catch { /* bỏ qua */ }
    const own = ids.find((u) => { try { const x = new URL(u); return (x.protocol === 'http:' || x.protocol === 'https:') && !!uiHost && x.host === uiHost; } catch { return false; } });
    records.push({
      identifier, handle, deleted, datestamp: isNaN(ds.getTime()) ? new Date() : ds,
      title: clean(txt(dc.title)[0], 500) || '(Không có nhan đề)',
      authors: uniq([...txt(dc.creator), ...txt(dc.contributor)], 12),
      year: yearOf(txt(dc.date).find((x) => !/T\d\d:/.test(x)) ?? txt(dc.date)[0]),
      itemType: clean(txt(dc.type)[0], 100) || null,
      publisher: clean(txt(dc.publisher)[0], 200) || null,
      abstract: clean(txt(dc.description)[0], 1500),
      subjects: uniq(txt(dc.subject), 12, 100),
      language: clean(txt(dc.language)[0], 20) || null,
      formats: uniq(txt(dc.format), 5, 100),
      itemUrl: own ?? (ui && handle ? `${ui}/handle/${handle}` : null),
    });
  }
  const tok = lr.resumptionToken;
  const token = typeof tok === 'string' ? tok : typeof tok === 'object' ? (tok['#text'] ?? null) : null;
  return { records, token: token && token.trim() ? token.trim() : null, error: null };
}

/** Gọi một trang ListRecords (trang đầu theo from/set, các trang sau theo resumptionToken). */
export async function oaiPage(cfg: LibraryConfig, opts: { token?: string | null; from?: Date | null }) {
  const p = new URLSearchParams({ verb: 'ListRecords' });
  if (opts.token) p.set('resumptionToken', opts.token);
  else {
    p.set('metadataPrefix', 'oai_dc');
    if (cfg.oaiSet) p.set('set', cfg.oaiSet);
    if (opts.from) p.set('from', opts.from.toISOString().replace(/\.\d{3}Z$/, 'Z'));
  }
  const r = await get(`${cfg.oai}?${p}`, 'text/xml');
  if (!r.ok) throw new LibraryError(`OAI-PMH báo lỗi ${r.status}`);
  const body = await r.text();
  if (body.length > 20 * 1024 * 1024) throw new LibraryError('Trang OAI-PMH quá lớn');
  return parseListRecords(body, cfg.ui);
}

/** Bản ghi OAI thành tài liệu để gắn vào bài (không biết tệp và quyền tải). */
export const fromOaiRecord = (r: { identifier: string; handle: string | null; title: string; authors: string[]; year: string | null; itemType: string | null; publisher: string | null; abstract: string; subjects: string[]; language: string | null; formats?: string[] }): LibItem => ({
  source: 'oai', itemId: r.identifier, handle: r.handle, title: r.title, authors: r.authors, year: r.year, itemType: r.itemType, publisher: r.publisher,
  abstract: r.abstract, subjects: r.subjects, language: r.language, access: 'UNKNOWN', files: [],
});

// ─── Liên kết cho trình duyệt ───

export function itemLink(ui: string | null, ref: { source: string; itemId: string; handle: string | null; itemUrl?: string | null }) {
  if (ref.itemUrl) return ref.itemUrl;
  if (!ui) return null;
  if (ref.handle && isHandle(ref.handle)) return `${ui}/handle/${ref.handle}`;
  if (ref.source === 'rest' && isUuid(ref.itemId)) return `${ui}/items/${ref.itemId}`;
  return null;
}
/** Tệp mở công khai: đọc thẳng từ REST; tệp hạn chế: qua giao diện thư viện để người học đăng nhập thư viện. */
export function fileLink(urls: { ui: string | null; server: string | null }, file: { id: string; open: boolean }) {
  if (!isUuid(file.id)) return null;
  if (file.open && urls.server) return `${urls.server}/api/core/bitstreams/${file.id}/content`;
  if (urls.ui) return `${urls.ui}/bitstreams/${file.id}/download`;
  return null;
}
