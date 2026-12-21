import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { assertXlsxSafe, loadZipSafely, SMALL_ZIP } from '../../common/zip-limits.js';
import { XMLParser } from 'fast-xml-parser';
import { newId } from '../../common/ids.js';
import { normalizeQuestion, TRUE_FALSE_OPTIONS } from './grade.js';
import type { VQuestion } from '../catalog/version.js';

/**
 * Nhập, xuất ngân hàng câu hỏi:
 * - QTI 3.0 (gói nội dung IMS: imsmanifest.xml + mỗi câu một tệp XML), nhập được cả QTI 2.1;
 * - Excel theo mẫu tiếng Việt cho giảng viên.
 */
type Q = Omit<VQuestion, 'id'> & { id?: string };
export interface ImportResult { questions: Q[]; skipped: { name: string; reason: string }[] }

const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ident = (i: number) => `C${i + 1}`;
const RP = 'https://purl.imsglobal.org/spec/qti/v3p0/rptemplates';

// ───────────── QTI 3.0: xuất ─────────────

function itemXml(q0: VQuestion, n: number) {
  const q = q0.kind === 'TRUE_FALSE' ? { ...q0, options: TRUE_FALSE_OPTIONS } : q0;
  const idOf = new Map(q.options.map((o, i) => [o.id, q.kind === 'TRUE_FALSE' ? o.id : ident(i)]));
  const pts = q.points ?? 1;
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" identifier="Q${n}" title="${esc(q.text.slice(0, 80))}" adaptive="false" time-dependent="false" xml:lang="vi"${q.tags?.length ? ` label="${esc(q.tags.join(';'))}"` : ''}>`;
  const outcome = `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" normal-maximum="${pts}"><qti-default-value><qti-value>0</qti-value></qti-default-value></qti-outcome-declaration>`;
  const prompt = `<qti-prompt>${esc(q.text)}</qti-prompt>`;
  const feedback = q.explanation ? `<qti-modal-feedback outcome-identifier="FEEDBACK" identifier="EXPLAIN" show-hide="show"><qti-content-body><p>${esc(q.explanation)}</p></qti-content-body></qti-modal-feedback>` : '';
  const fbOut = q.explanation ? '<qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>' : '';
  switch (q.kind) {
    case 'SINGLE': case 'MULTIPLE': case 'TRUE_FALSE': {
      const card = q.kind === 'MULTIPLE' ? 'multiple' : 'single';
      return `${head}<qti-response-declaration identifier="RESPONSE" cardinality="${card}" base-type="identifier"><qti-correct-response>${q.correct.map((c) => `<qti-value>${idOf.get(c)}</qti-value>`).join('')}</qti-correct-response></qti-response-declaration>${outcome}${fbOut}`
        + `<qti-item-body><qti-choice-interaction response-identifier="RESPONSE" shuffle="false" max-choices="${q.kind === 'MULTIPLE' ? 0 : 1}">${prompt}${q.options.map((o) => `<qti-simple-choice identifier="${idOf.get(o.id)}">${esc(o.text)}</qti-simple-choice>`).join('')}</qti-choice-interaction></qti-item-body>`
        + `<qti-response-processing template="${RP}/match_correct.xml"/>${feedback}</qti-assessment-item>`;
    }
    case 'FILL_BLANK':
      return `${head}<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string"><qti-correct-response><qti-value>${esc(q.correct[0])}</qti-value></qti-correct-response>`
        + `<qti-mapping default-value="0">${q.correct.map((c) => `<qti-map-entry map-key="${esc(c)}" mapped-value="${pts}" case-sensitive="false"/>`).join('')}</qti-mapping></qti-response-declaration>${outcome}${fbOut}`
        + `<qti-item-body><p>${esc(q.text)}</p><p><qti-text-entry-interaction response-identifier="RESPONSE" expected-length="20"/></p></qti-item-body>`
        + `<qti-response-processing template="${RP}/map_response.xml"/>${feedback}</qti-assessment-item>`;
    case 'MATCHING': {
      const lefts: { id: string; text: string }[] = q.data?.lefts ?? [];
      const L = new Map(lefts.map((l, i) => [l.id, `L${i + 1}`])), R = new Map(q.options.map((o, i) => [o.id, `R${i + 1}`]));
      return `${head}<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair"><qti-correct-response>${lefts.map((l) => `<qti-value>${L.get(l.id)} ${R.get(l.id)}</qti-value>`).join('')}</qti-correct-response></qti-response-declaration>${outcome}${fbOut}`
        + `<qti-item-body><qti-match-interaction response-identifier="RESPONSE" shuffle="true" max-associations="${lefts.length}">${prompt}`
        + `<qti-simple-match-set>${lefts.map((l) => `<qti-simple-associable-choice identifier="${L.get(l.id)}" match-max="1">${esc(l.text)}</qti-simple-associable-choice>`).join('')}</qti-simple-match-set>`
        + `<qti-simple-match-set>${q.options.map((o) => `<qti-simple-associable-choice identifier="${R.get(o.id)}" match-max="1">${esc(o.text)}</qti-simple-associable-choice>`).join('')}</qti-simple-match-set>`
        + `</qti-match-interaction></qti-item-body><qti-response-processing template="${RP}/match_correct.xml"/>${feedback}</qti-assessment-item>`;
    }
    case 'ORDERING':
      return `${head}<qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier"><qti-correct-response>${q.correct.map((c) => `<qti-value>${idOf.get(c)}</qti-value>`).join('')}</qti-correct-response></qti-response-declaration>${outcome}${fbOut}`
        + `<qti-item-body><qti-order-interaction response-identifier="RESPONSE" shuffle="true">${prompt}${q.options.map((o) => `<qti-simple-choice identifier="${idOf.get(o.id)}">${esc(o.text)}</qti-simple-choice>`).join('')}</qti-order-interaction></qti-item-body>`
        + `<qti-response-processing template="${RP}/match_correct.xml"/>${feedback}</qti-assessment-item>`;
    case 'SHORT_ANSWER':
      return `${head}<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string"/>${outcome}`
        + `<qti-item-body><qti-extended-text-interaction response-identifier="RESPONSE">${prompt}</qti-extended-text-interaction></qti-item-body></qti-assessment-item>`;
  }
}

export async function exportQti(questions: VQuestion[], title: string) {
  const zip = new JSZip();
  const res = questions.map((q, i) => {
    const href = `items/q${i + 1}.xml`;
    zip.file(href, itemXml(q, i + 1));
    return `<resource identifier="RES-Q${i + 1}" type="imsqti_item_xmlv3p0" href="${href}"><file href="${href}"/></resource>`;
  });
  zip.file('imsmanifest.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p1" identifier="MANIFEST-${newId()}">`
    + `<metadata><schema>QTI Package</schema><schemaversion>3.0.0</schemaversion></metadata><organizations/><resources>${res.join('')}</resources></manifest>\n`);
  void title;
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ───────────── QTI 2.1 và 3.0: nhập ─────────────

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, textNodeName: '#text', trimValues: true, isArray: (n) => /simple-?choice|simpleChoice|simple-associable-choice|simpleAssociableChoice|simple-match-set|simpleMatchSet|value|map-entry|mapEntry|resource|file|^p$/i.test(n) });
const arr = (x: any) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const pick = (n: any, ...names: string[]) => { for (const k of names) if (n?.[k] !== undefined) return n[k]; return undefined; };
/** Lấy toàn bộ chữ trong một nút (bỏ thẻ). */
function textOf(n: any): string {
  if (n === null || n === undefined) return '';
  if (typeof n !== 'object') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join(' ');
  return Object.entries(n).filter(([k]) => !k.startsWith('@_')).map(([, v]) => textOf(v)).join(' ').replace(/\s+/g, ' ').trim();
}
/** Tìm nút đầu tiên có tên trong danh sách, ở bất kỳ độ sâu nào. */
function find(n: any, names: string[]): any {
  if (!n || typeof n !== 'object') return undefined;
  for (const k of Object.keys(n)) {
    if (names.includes(k)) return n[k];
    const r = find(n[k], names);
    if (r !== undefined) return r;
  }
  return undefined;
}

export function parseQtiItem(xml: string, name: string): { q?: Q; reason?: string } {
  let doc: any;
  try { doc = parser.parse(xml); } catch { return { reason: 'XML không hợp lệ' }; }
  const item = pick(doc, 'qti-assessment-item', 'assessmentItem');
  if (!item) return { reason: 'không phải câu hỏi QTI' };
  const rd = arr(pick(item, 'qti-response-declaration', 'responseDeclaration'))[0] ?? {};
  const correctVals: string[] = arr(pick(pick(rd, 'qti-correct-response', 'correctResponse') ?? {}, 'qti-value', 'value')).map((v: any) => textOf(v));
  const mapKeys: string[] = arr(pick(pick(rd, 'qti-mapping', 'mapping') ?? {}, 'qti-map-entry', 'mapEntry')).map((e: any) => e['@_map-key'] ?? e['@_mapKey']).filter(Boolean);
  const body = pick(item, 'qti-item-body', 'itemBody') ?? {};
  const label = String(item['@_label'] ?? '');
  const tags = label ? label.split(';').map((t) => t.trim()).filter(Boolean) : [];
  const fb = textOf(pick(item, 'qti-modal-feedback', 'modalFeedback'));
  const promptOf = (inter: any) => textOf(pick(inter, 'qti-prompt', 'prompt')) || textOf(Object.fromEntries(Object.entries(body).filter(([k]) => !/interaction/i.test(k)))) || String(item['@_title'] ?? '');
  const choicesOf = (inter: any) => arr(pick(inter, 'qti-simple-choice', 'simpleChoice')).map((c: any) => ({ ident: String(c['@_identifier']), text: textOf(c) }));
  const base = { explanation: fb, tags, difficulty: 2, points: Number(pick(arr(pick(item, 'qti-outcome-declaration', 'outcomeDeclaration'))[0] ?? {}, '@_normal-maximum', '@_normalMaximum')) || 1 };

  let inter = find(body, ['qti-choice-interaction', 'choiceInteraction']);
  if (inter) {
    inter = arr(inter)[0];
    const ch = choicesOf(inter);
    const ids = new Map(ch.map((c) => [c.ident, newId().slice(-8)]));
    const multi = (rd['@_cardinality'] ?? 'single') === 'multiple' || Number(inter['@_max-choices'] ?? inter['@_maxChoices'] ?? 1) !== 1;
    const tf = !multi && ch.length === 2 && ch.every((c) => ['true', 'false'].includes(c.ident.toLowerCase()));
    const raw = tf
      ? { kind: 'TRUE_FALSE', text: promptOf(inter), correct: [correctVals[0]?.toLowerCase()], options: [] }
      : { kind: multi ? 'MULTIPLE' : 'SINGLE', text: promptOf(inter), options: ch.map((c) => ({ id: ids.get(c.ident), text: c.text })), correct: correctVals.map((v) => ids.get(v)).filter(Boolean) };
    return finish({ ...base, ...raw }, name);
  }
  inter = find(body, ['qti-text-entry-interaction', 'textEntryInteraction']);
  if (inter) {
    const acc = [...new Set([...correctVals, ...mapKeys])];
    const text = textOf(Object.fromEntries(Object.entries(body).filter(([k]) => !/interaction/i.test(k)))) || String(item['@_title'] ?? '');
    return finish({ ...base, kind: 'FILL_BLANK', text, correct: acc, options: [] }, name);
  }
  inter = find(body, ['qti-match-interaction', 'matchInteraction']);
  if (inter) {
    inter = arr(inter)[0];
    const sets = arr(pick(inter, 'qti-simple-match-set', 'simpleMatchSet'));
    if (sets.length !== 2) return { reason: 'câu ghép đôi cần đúng hai cột' };
    const col = (s: any) => arr(pick(s, 'qti-simple-associable-choice', 'simpleAssociableChoice')).map((c: any) => ({ ident: String(c['@_identifier']), text: textOf(c) }));
    const left = col(sets[0]), right = col(sets[1]);
    const pairs = correctVals.map((v) => v.split(/\s+/));
    const lefts: any[] = [], options: any[] = [];
    for (const [l, r] of pairs) {
      const L = left.find((x) => x.ident === l), R = right.find((x) => x.ident === r);
      if (!L || !R) continue;
      const id = newId().slice(-8);
      lefts.push({ id, text: L.text }); options.push({ id, text: R.text });
    }
    return finish({ ...base, kind: 'MATCHING', text: promptOf(inter), options, correct: [], data: { lefts } }, name);
  }
  inter = find(body, ['qti-order-interaction', 'orderInteraction']);
  if (inter) {
    inter = arr(inter)[0];
    const ch = choicesOf(inter);
    const ids = new Map(ch.map((c) => [c.ident, newId().slice(-8)]));
    return finish({ ...base, kind: 'ORDERING', text: promptOf(inter), options: ch.map((c) => ({ id: ids.get(c.ident), text: c.text })), correct: correctVals.map((v) => ids.get(v)) }, name);
  }
  inter = find(body, ['qti-extended-text-interaction', 'extendedTextInteraction']);
  if (inter) return finish({ ...base, kind: 'SHORT_ANSWER', text: promptOf(arr(inter)[0]), options: [], correct: [] }, name);
  return { reason: 'loại tương tác chưa hỗ trợ' };
}

function finish(raw: any, name: string): { q?: Q; reason?: string } {
  const r = normalizeQuestion(raw);
  if ('error' in r) return { reason: r.error };
  void name;
  return { q: r.q };
}

export async function importQti(buf: Buffer, filename: string): Promise<ImportResult> {
  const out: ImportResult = { questions: [], skipped: [] };
  const files: { name: string; xml: string }[] = [];
  if (/\.zip$/i.test(filename)) {
    const { zip } = await loadZipSafely(buf, SMALL_ZIP, 'Không mở được tệp ZIP');
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    if (names.length > 2000) throw new Error('Gói có quá nhiều tệp');
    const man = names.find((n) => /(^|\/)imsmanifest\.xml$/i.test(n));
    let hrefs: string[] = [];
    if (man) {
      const m = parser.parse(await zip.files[man].async('string'));
      const base = man.replace(/imsmanifest\.xml$/i, '');
      hrefs = arr(find(m, ['resource'])).filter((r: any) => /imsqti_item/i.test(String(r['@_type'] ?? ''))).map((r: any) => base + String(r['@_href']));
    }
    if (!hrefs.length) hrefs = names.filter((n) => /\.xml$/i.test(n) && !/imsmanifest/i.test(n));
    for (const h of hrefs) {
      const f = zip.files[h];
      if (!f) { out.skipped.push({ name: h, reason: 'thiếu tệp trong gói' }); continue; }
      files.push({ name: h, xml: await f.async('string') });
    }
  } else files.push({ name: filename, xml: buf.toString('utf8') });
  for (const f of files) {
    const r = parseQtiItem(f.xml, f.name);
    if (r.q) out.questions.push(r.q); else out.skipped.push({ name: f.name, reason: r.reason ?? 'không đọc được' });
  }
  return out;
}

// ───────────── Excel ─────────────

const KIND_VI: Record<string, string> = { SINGLE: 'Một đáp án', MULTIPLE: 'Nhiều đáp án', TRUE_FALSE: 'Đúng sai', FILL_BLANK: 'Điền khuyết', MATCHING: 'Ghép đôi', ORDERING: 'Sắp xếp', SHORT_ANSWER: 'Tự luận' };
const VI_KIND = Object.fromEntries(Object.entries(KIND_VI).map(([k, v]) => [v.toLowerCase(), k]));
const LETTERS = 'ABCDEFGHIJ';
const HEAD = ['Loại', 'Câu hỏi', 'Lựa chọn A', 'Lựa chọn B', 'Lựa chọn C', 'Lựa chọn D', 'Lựa chọn E', 'Lựa chọn F', 'Đáp án', 'Giải thích', 'Nhãn', 'Độ khó (1-3)', 'Điểm'];
const GUIDE = [
  ['Một đáp án', 'Đáp án là chữ cái của lựa chọn đúng, ví dụ B'],
  ['Nhiều đáp án', 'Đáp án là các chữ cái, cách nhau bằng dấu phẩy, ví dụ A,C'],
  ['Đúng sai', 'Để trống các ô lựa chọn; đáp án là Đúng hoặc Sai'],
  ['Điền khuyết', 'Để trống các ô lựa chọn; đáp án là các cách viết được chấp nhận, cách nhau bằng dấu |'],
  ['Ghép đôi', 'Mỗi ô lựa chọn viết "vế trái => vế phải"; để trống ô đáp án'],
  ['Sắp xếp', 'Viết các mục vào ô lựa chọn theo đúng thứ tự; để trống ô đáp án'],
  ['Tự luận', 'Để trống các ô lựa chọn; ô đáp án ghi bài mẫu (không bắt buộc), giảng viên chấm tay'],
];

export async function exportExcel(questions: VQuestion[], template = false) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Câu hỏi');
  ws.addRow(HEAD).font = { bold: true };
  ws.columns.forEach((c, i) => { c.width = i === 1 ? 50 : i >= 2 && i <= 7 ? 22 : 16; });
  const rows = template ? [
    { kind: 'SINGLE', text: 'Lệnh nào tạo commit mới?', options: [{ id: 'a', text: 'git commit' }, { id: 'b', text: 'git push' }], correct: ['a'], explanation: 'git push gửi commit lên máy chủ', tags: ['git'], difficulty: 1, points: 1 },
    { kind: 'FILL_BLANK', text: 'Lệnh tạo kho Git mới là git ___', options: [], correct: ['init'], explanation: '', tags: ['git'], difficulty: 1, points: 1 },
  ] as any[] : questions;
  for (const q of rows) {
    const opts: string[] = q.kind === 'MATCHING' ? (q.data?.lefts ?? []).map((l: any) => `${l.text} => ${q.options.find((o: any) => o.id === l.id)?.text ?? ''}`)
      : q.kind === 'ORDERING' ? q.correct.map((id: string) => q.options.find((o: any) => o.id === id)?.text ?? '')
      : q.kind === 'SINGLE' || q.kind === 'MULTIPLE' ? q.options.map((o: any) => o.text) : [];
    const ans = q.kind === 'SINGLE' || q.kind === 'MULTIPLE' ? q.correct.map((c: string) => LETTERS[q.options.findIndex((o: any) => o.id === c)]).join(',')
      : q.kind === 'TRUE_FALSE' ? (q.correct[0] === 'true' ? 'Đúng' : 'Sai')
      : q.kind === 'FILL_BLANK' ? q.correct.join(' | ') : q.kind === 'SHORT_ANSWER' ? (q.data?.sampleAnswer ?? '') : '';
    ws.addRow([KIND_VI[q.kind], q.text, ...Array.from({ length: 6 }, (_, i) => opts[i] ?? ''), ans, q.explanation ?? '', (q.tags ?? []).join(', '), q.difficulty ?? 2, q.points ?? 1]);
  }
  const g = wb.addWorksheet('Hướng dẫn');
  g.addRow(['Loại', 'Cách điền']).font = { bold: true };
  GUIDE.forEach((r) => g.addRow(r));
  g.getColumn(1).width = 16; g.getColumn(2).width = 90;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function importExcel(buf: Buffer): Promise<ImportResult> {
  await assertXlsxSafe(buf);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as any); } catch { throw new Error('Không đọc được tệp Excel'); }
  const ws = wb.getWorksheet('Câu hỏi') ?? wb.worksheets[0];
  const out: ImportResult = { questions: [], skipped: [] };
  const cell = (r: ExcelJS.Row, i: number) => { const v: any = r.getCell(i).value; return String(v?.richText ? v.richText.map((t: any) => t.text).join('') : v?.text ?? v?.result ?? v ?? '').trim(); };
  ws?.eachRow((r, n) => {
    if (n === 1 || n > 2001) return;
    const name = `Dòng ${n}`;
    const kind = VI_KIND[cell(r, 1).toLowerCase()];
    const text = cell(r, 2);
    if (!kind && !text) return;
    if (!kind) { out.skipped.push({ name, reason: `loại câu "${cell(r, 1)}" không có trong mẫu` }); return; }
    const opts = [3, 4, 5, 6, 7, 8].map((i) => cell(r, i)).filter(Boolean);
    const ans = cell(r, 9);
    const base = { kind, text, explanation: cell(r, 10), tags: cell(r, 11).split(',').map((t) => t.trim()).filter(Boolean), difficulty: Number(cell(r, 12)) || 2, points: Number(cell(r, 13).replace(',', '.')) || 1 };
    const ids = opts.map(() => newId().slice(-8));
    let raw: any;
    if (kind === 'SINGLE' || kind === 'MULTIPLE') {
      raw = { ...base, options: opts.map((t, i) => ({ id: ids[i], text: t })), correct: ans.toUpperCase().split(/[,;\s]+/).filter(Boolean).map((l) => ids[LETTERS.indexOf(l)]).filter(Boolean) };
    } else if (kind === 'TRUE_FALSE') raw = { ...base, options: [], correct: [/^(đúng|dung|true|đ|d)$/i.test(ans) ? 'true' : /^(sai|false|s)$/i.test(ans) ? 'false' : ''] };
    else if (kind === 'FILL_BLANK') raw = { ...base, options: [], correct: ans.split('|').map((x) => x.trim()) };
    else if (kind === 'MATCHING') {
      const pairs = opts.map((o) => o.split('=>').map((x) => x.trim()));
      if (pairs.some((p) => p.length !== 2 || !p[0] || !p[1])) { out.skipped.push({ name, reason: 'ô ghép đôi cần dạng "vế trái => vế phải"' }); return; }
      raw = { ...base, options: pairs.map((p, i) => ({ id: ids[i], text: p[1] })), correct: [], data: { lefts: pairs.map((p, i) => ({ id: ids[i], text: p[0] })) } };
    } else if (kind === 'ORDERING') raw = { ...base, options: opts.map((t, i) => ({ id: ids[i], text: t })), correct: ids };
    else raw = { ...base, options: [], correct: [], data: { sampleAnswer: ans } };
    const res = normalizeQuestion(raw);
    if ('error' in res) out.skipped.push({ name, reason: res.error }); else out.questions.push(res.q);
  });
  return out;
}
