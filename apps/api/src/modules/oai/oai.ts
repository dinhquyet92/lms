/** OAI-PMH 2.0: danh mục khóa học công khai (oai_dc) cho thư viện số và bên thu thập khác. Hàm thuần, không đụng CSDL. */
export const NS = 'http://www.openarchives.org/OAI/2.0/';
export const PAGE = 100;

export const esc = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

export interface OaiCourse {
  id: string; slug: string; title: string; summary: string; instructor: string; category: string; level: string; updatedAt: Date;
}

export const oaiId = (host: string, slug: string) => `oai:${host}:${slug}`;
export const slugFromOaiId = (host: string, id: string) => (id.startsWith(`oai:${host}:`) ? id.slice(`oai:${host}:`.length) : null);

export function header(host: string, c: OaiCourse) {
  return `<header><identifier>${esc(oaiId(host, c.slug))}</identifier><datestamp>${iso(c.updatedAt)}</datestamp><setSpec>${esc(setSpec(c.category))}</setSpec></header>`;
}

/** setSpec chỉ gồm chữ, số, gạch dưới; bỏ dấu tiếng Việt. */
export function setSpec(category: string) {
  return category.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'khac';
}

export function record(host: string, webOrigin: string, c: OaiCourse) {
  const url = `${webOrigin}/courses/${encodeURIComponent(c.slug)}`;
  // dc:identifier đầu tiên là trang khóa học để bên thu thập dựng liên kết
  return `<record>${header(host, c)}<metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai_dc/ http://www.openarchives.org/OAI/2.0/oai_dc.xsd">`
    + `<dc:title>${esc(c.title)}</dc:title><dc:creator>${esc(c.instructor)}</dc:creator><dc:description>${esc(c.summary)}</dc:description>`
    + `<dc:subject>${esc(c.category)}</dc:subject><dc:type>Course</dc:type><dc:language>vi</dc:language><dc:date>${iso(c.updatedAt).slice(0, 10)}</dc:date><dc:identifier>${esc(url)}</dc:identifier>`
    + `</oai_dc:dc></metadata></record>`;
}

export function envelope(requestUrl: string, attrs: Record<string, string>, body: string, now = new Date()) {
  const a = Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><OAI-PMH xmlns="${NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${NS} http://www.openarchives.org/OAI/2.0/OAI-PMH.xsd"><responseDate>${iso(now)}</responseDate><request${a}>${esc(requestUrl)}</request>${body}</OAI-PMH>`;
}

export const error = (code: string, msg: string) => `<error code="${code}">${esc(msg)}</error>`;

/** Mốc từ/đến theo độ chi tiết giây (YYYY-MM-DDThh:mm:ssZ) hoặc ngày (YYYY-MM-DD); null nếu sai dạng. */
export function parseOaiDate(v: string, endOfDay = false): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const d = new Date(`${v}T${endOfDay ? '23:59:59' : '00:00:00'}Z`); return isNaN(+d) ? null : d; }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)) { const d = new Date(v); return isNaN(+d) ? null : d; }
  return null;
}

export const encodeToken = (c: { at: Date; id: string; from?: Date; until?: Date; set?: string }) =>
  Buffer.from(JSON.stringify({ a: c.at.toISOString(), i: c.id, f: c.from?.toISOString(), u: c.until?.toISOString(), s: c.set })).toString('base64url');

export function decodeToken(t: string) {
  try {
    const j = JSON.parse(Buffer.from(t, 'base64url').toString());
    const at = new Date(j.a); if (isNaN(+at) || typeof j.i !== 'string') return null;
    return { at, id: j.i as string, from: j.f ? new Date(j.f) : undefined, until: j.u ? new Date(j.u) : undefined, set: typeof j.s === 'string' ? j.s : undefined };
  } catch { return null; }
}
