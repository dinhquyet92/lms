import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { posix } from 'node:path';
import { loadZipSafely, ZipLimitError } from '../../common/zip-limits.js';

export type Standard = 'SCORM12' | 'SCORM2004' | 'CMI5';
export interface ParsedPackage {
  standard: Standard; title: string; launch: string;
  auId?: string; moveOn?: string; masteryScore?: number | null;
  /** Đường dẫn trong gói (đã bỏ thư mục gốc bọc ngoài nếu có) */
  files: { path: string; entry: JSZip.JSZipObject }[];
  sizeBytes: number; warnings: string[];
}

export const LIMITS = { maxFiles: 5000, maxBytes: 500 * 1024 * 1024, maxRatio: 200 };

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, textNodeName: '#text', isArray: (n) => ['item', 'resource', 'organization', 'au', 'block', 'langstring', 'file'].includes(n) });
const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const text = (x: any): string => (x === undefined || x === null ? '' : typeof x === 'object' ? String(x['#text'] ?? '') : String(x)).trim();
const langText = (t: any) => text(arr(t?.langstring)[0] ?? t);

/** Chuẩn hóa một đường dẫn trong gói; trả null nếu đi ra ngoài thư mục gói (zip-slip) hay có ký tự lạ. */
export function safePath(p: string): string | null {
  if (!p || p.includes('\0') || p.includes('\\') || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const n = posix.normalize(p);
  if (n === '..' || n.startsWith('../') || n.split('/').includes('..') || n.startsWith('/')) return null;
  return n.replace(/^\.\//, '');
}

export class PackageError extends Error {}

/**
 * Đọc gói .zip: kiểm tra an toàn (đường dẫn, số file, dung lượng giải nén, tỉ lệ nén), nhận dạng chuẩn
 * (imsmanifest.xml của SCORM 1.2 hoặc 2004, cmi5.xml của cmi5), tìm trang mở đầu.
 */
export async function parsePackage(buf: Buffer): Promise<ParsedPackage> {
  // Đếm dung lượng giải nén thật (không tin số liệu tệp zip tự khai) trước khi đọc bất kỳ tệp nào
  let zip: JSZip, total: number;
  try {
    ({ zip, totalBytes: total } = await loadZipSafely(buf, { maxFiles: LIMITS.maxFiles, maxTotalBytes: LIMITS.maxBytes, maxEntryBytes: LIMITS.maxBytes, maxRatio: LIMITS.maxRatio }, 'Tệp không phải gói .zip hợp lệ'));
  } catch (e) {
    if (e instanceof ZipLimitError) throw new PackageError(e.message);
    throw e;
  }
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  if (!entries.length) throw new PackageError('Gói rỗng');
  for (const e of entries) {
    // JSZip tự đổi tên "../x" thành "x"; xét tên gốc để từ chối gói cố ghi ra ngoài thư mục
    const orig = (e as any).unsafeOriginalName ?? e.name;
    if (!safePath(orig) || !safePath(e.name)) throw new PackageError(`Gói có đường dẫn không an toàn: ${String(orig).slice(0, 120)}`);
  }

  // Manifest ở gốc, hoặc trong một thư mục bọc ngoài duy nhất
  const find = (name: string) => entries.filter((e) => posix.basename(e.name).toLowerCase() === name).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  const man = find('imsmanifest.xml'), cmi5 = find('cmi5.xml');
  const pick = cmi5 && (!man || cmi5.name.split('/').length <= man.name.split('/').length) ? cmi5 : man;
  if (!pick) throw new PackageError('Không thấy imsmanifest.xml (SCORM) hoặc cmi5.xml (cmi5) trong gói');
  const root = posix.dirname(pick.name) === '.' ? '' : `${posix.dirname(pick.name)}/`;
  const files = entries.filter((e) => e.name.startsWith(root)).map((e) => ({ path: safePath(e.name.slice(root.length))!, entry: e }));
  const has = (p: string) => files.some((f) => f.path === p);
  const xml = parser.parse(await pick.async('string'));
  const warnings: string[] = [];
  let out: Omit<ParsedPackage, 'files' | 'sizeBytes' | 'warnings'>;

  if (pick === cmi5) {
    const cs = xml.courseStructure;
    if (!cs) throw new PackageError('cmi5.xml không có courseStructure');
    const aus = [...arr<any>(cs.au), ...arr<any>(cs.block).flatMap((b) => arr<any>(b.au))];
    if (!aus.length) throw new PackageError('cmi5.xml không có AU nào');
    if (aus.length > 1) warnings.push(`Gói có ${aus.length} AU, bài này dùng AU đầu tiên`);
    const au = aus[0];
    const url = text(au.url);
    if (!url) throw new PackageError('AU không có url');
    const isAbs = /^https?:\/\//i.test(url);
    if (!isAbs && !safePath(url.split('?')[0])) throw new PackageError('url của AU không hợp lệ');
    if (!isAbs && !has(safePath(url.split('?')[0])!)) throw new PackageError(`Không thấy trang ${url} trong gói`);
    if (isAbs) throw new PackageError('AU trỏ tới địa chỉ bên ngoài; hệ thống chỉ nhận nội dung nằm trong gói');
    const ms = au['@masteryScore'] !== undefined ? Number(au['@masteryScore']) : null;
    out = {
      standard: 'CMI5', title: langText(au.title) || langText(cs.course?.title) || 'Bài cmi5', launch: url,
      auId: String(au['@id'] ?? ''), moveOn: String(au['@moveOn'] ?? 'NotApplicable'), masteryScore: ms !== null && ms >= 0 && ms <= 1 ? ms : null,
    };
    if (!out.auId) throw new PackageError('AU không có id');
  } else {
    const m = xml.manifest;
    if (!m) throw new PackageError('imsmanifest.xml không có thẻ manifest');
    const ver = text(m.metadata?.schemaversion);
    const standard: Standard = /^2004|CAM 1\.3/i.test(ver) ? 'SCORM2004' : ver === '1.2' || !ver ? 'SCORM12' : /1\.3/.test(ver) ? 'SCORM2004' : 'SCORM12';
    const orgs = m.organizations;
    const org = arr<any>(orgs?.organization).find((o) => o['@identifier'] === orgs?.['@default']) ?? arr<any>(orgs?.organization)[0];
    const resources = arr<any>(m.resources?.resource);
    const flat = (items: any[]): any[] => items.flatMap((i) => [i, ...flat(arr(i.item))]);
    const items = flat(arr(org?.item)).filter((i) => i['@identifierref']);
    const scoType = (r: any) => String(r['@scormtype'] ?? r['@scormType'] ?? '').toLowerCase();
    let item = items[0], res = item ? resources.find((r) => r['@identifier'] === item['@identifierref']) : null;
    if (!res) res = resources.find((r) => scoType(r) === 'sco' && r['@href']) ?? resources.find((r) => r['@href']);
    if (!res?.['@href']) throw new PackageError('Manifest không chỉ ra trang mở đầu (resource có href)');
    if (items.filter((i) => resources.find((r) => r['@identifier'] === i['@identifierref'] && scoType(r) === 'sco')).length > 1) warnings.push('Gói có nhiều SCO; bài này mở SCO đầu tiên, các SCO còn lại cần liên kết trong nội dung');
    const base = [m.resources?.['@base'], res['@base']].filter(Boolean).join('');
    const href = `${base}${res['@href']}`;
    const [path, query] = href.split('?');
    const sp = safePath(decodeURI(path));
    if (/^https?:\/\//i.test(href)) throw new PackageError('Trang mở đầu trỏ ra ngoài gói');
    if (!sp || !has(sp)) throw new PackageError(`Không thấy trang mở đầu ${href} trong gói`);
    const params = String(item?.['@parameters'] ?? '').replace(/^\?/, '');
    const q = [query, params].filter(Boolean).join('&');
    out = { standard, title: text(org?.title) || text(item?.title) || 'Bài SCORM', launch: q ? `${sp}?${q}` : sp };
  }
  return { ...out, files, sizeBytes: total, warnings };
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', xml: 'application/xml', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', mp3: 'audio/mpeg', mp4: 'video/mp4', webm: 'video/webm', ogg: 'audio/ogg', wav: 'audio/wav',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', pdf: 'application/pdf', swf: 'application/octet-stream', vtt: 'text/vtt',
};
export const contentType = (p: string) => TYPES[posix.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream';
