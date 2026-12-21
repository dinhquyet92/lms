import JSZip from 'jszip';
import { loadZipSafely, type ZipLimits } from '../../common/zip-limits.js';

/** Hạn mức gói Common Cartridge khi nhập: đếm dung lượng giải nén thật. */
const CC_LIMITS: ZipLimits = { maxFiles: 5000, maxTotalBytes: 300 * 1024 * 1024, maxEntryBytes: 100 * 1024 * 1024, maxRatio: 200 };
import { XMLParser } from 'fast-xml-parser';
import { posix } from 'node:path';
import { renderBody } from '../content/markdown.js';
import { safePath } from '../packages/manifest.js';

/**
 * IMS Common Cartridge 1.3: đóng gói khóa học để chuyển sang Moodle, Canvas, Blackboard... và nhận khóa từ đó.
 * - Bài đọc, bài tập, mô tả: trang HTML (webcontent); tài liệu đính kèm đi kèm trang.
 * - Video, gói SCORM: liên kết web (imswl) tới bài trên hệ thống, vì CC không có chỗ cho video HLS mã hóa.
 * - Bài kiểm tra: QTI 1.2 theo hồ sơ CC (một đáp án, nhiều đáp án, đúng sai, điền khuyết, tự luận).
 *   Câu ghép đôi và sắp xếp không có trong hồ sơ CC nên bị bỏ qua và được báo lại.
 */
const X = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
const page = (title: string, body: string) => `<!DOCTYPE html>\n<html lang="vi"><head><meta charset="utf-8"><title>${X(title)}</title></head><body><h1>${X(title)}</h1>\n${body}\n</body></html>`;
const fileName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'tep';

export interface CcCourse {
  title: string; summary: string; slug: string;
  sections: { title: string; lessons: { id: string; title: string; kind: string; body: string; bodyFormat: string; quiz?: any; assignment?: any; resources: { title: string; filename: string; storageKey: string }[] }[] }[];
}

export async function exportCc(c: CcCourse, readFile: (key: string) => Promise<Buffer>, webOrigin: string) {
  const zip = new JSZip();
  const items: string[] = [], res: string[] = [];
  const skipped: string[] = [];
  let n = 0;
  const rid = () => `R${(++n).toString().padStart(4, '0')}`;
  for (const [si, s] of c.sections.entries()) {
    const sub: string[] = [];
    for (const l of s.lessons) {
      const r = rid();
      const deps: string[] = [];
      for (const f of l.resources) {
        const p = `${r}/tep/${fileName(f.filename)}`;
        try { zip.file(p, await readFile(f.storageKey)); } catch { skipped.push(`Tệp "${f.filename}" của bài "${l.title}" không đọc được`); continue; }
        const fr = rid();
        res.push(`<resource identifier="${fr}" type="webcontent" href="${X(p)}"><file href="${X(p)}"/></resource>`);
        deps.push(fr);
      }
      const links = l.resources.map((f) => `<li><a href="tep/${X(encodeURIComponent(fileName(f.filename)))}">${X(f.title || f.filename)}</a></li>`).join('');
      const html = renderBody(l.body, l.bodyFormat as any) + (links ? `\n<h2>Tài liệu</h2><ul>${links}</ul>` : '');
      if (l.kind === 'QUIZ' && l.quiz) {
        const { xml, dropped } = qtiAssessment(r, l.title, l.quiz);
        if (dropped) skipped.push(`Bài kiểm tra "${l.title}": bỏ ${dropped} câu ghép đôi hoặc sắp xếp (hồ sơ CC không hỗ trợ)`);
        if ((l.quiz.drawRules ?? []).length) skipped.push(`Bài kiểm tra "${l.title}": quy tắc rút đề từ ngân hàng không có trong CC, chỉ xuất câu cố định`);
        zip.file(`${r}/assessment.xml`, xml);
        res.push(`<resource identifier="${r}" type="imsqti_xmlv1p2/imscc_xmlv1p3/assessment"><file href="${r}/assessment.xml"/></resource>`);
      } else if (l.kind === 'VIDEO' || l.kind === 'PACKAGE') {
        zip.file(`${r}/lien-ket.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<webLink xmlns="http://www.imsglobal.org/xsd/imsccv1p3/imswl_v1p3"><title>${X(l.title)}</title><url href="${X(`${webOrigin}/learn/${c.slug}?lesson=${l.id}`)}" target="_blank" windowFeatures=""/></webLink>`);
        res.push(`<resource identifier="${r}" type="imswl_xmlv1p3"><file href="${r}/lien-ket.xml"/></resource>`);
        if (l.kind === 'PACKAGE') skipped.push(`Bài "${l.title}" (gói SCORM, cmi5) được xuất thành liên kết; hãy tải gói gốc lên nền tảng nếu cần chạy tại đó`);
      } else {
        const extra = l.kind === 'ASSIGNMENT' && l.assignment ? `\n<h2>Cách chấm</h2><ul>${(l.assignment.rubric ?? []).map((x: any) => `<li>${X(x.title)}: ${x.maxPoints} điểm</li>`).join('')}</ul>` : '';
        zip.file(`${r}/bai.html`, page(l.title, html + extra));
        res.push(`<resource identifier="${r}" type="webcontent" href="${r}/bai.html"><file href="${r}/bai.html"/>${deps.map((d) => `<dependency identifierref="${d}"/>`).join('')}</resource>`);
      }
      sub.push(`<item identifier="I${r}" identifierref="${r}"><title>${X(l.title)}</title></item>`);
    }
    items.push(`<item identifier="S${si + 1}"><title>${X(s.title)}</title>${sub.join('')}</item>`);
  }
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="M_${X(c.slug)}" xmlns="http://www.imsglobal.org/xsd/imsccv1p3/imscp_v1p1" xmlns:lomimscc="http://ltsc.ieee.org/xsd/imsccv1p3/LOM/manifest" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<metadata><schema>IMS Common Cartridge</schema><schemaversion>1.3.0</schemaversion>
<lomimscc:lom><lomimscc:general><lomimscc:title><lomimscc:string language="vi">${X(c.title)}</lomimscc:string></lomimscc:title><lomimscc:description><lomimscc:string language="vi">${X(c.summary)}</lomimscc:string></lomimscc:description><lomimscc:language>vi</lomimscc:language></lomimscc:general></lomimscc:lom></metadata>
<organizations><organization identifier="O1" structure="rooted-hierarchy"><item identifier="ROOT">${items.join('\n')}</item></organization></organizations>
<resources>${res.join('\n')}</resources>
</manifest>`;
  zip.file('imsmanifest.xml', manifest);
  return { buffer: Buffer.from(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })), skipped };
}

function qtiAssessment(ident: string, title: string, quiz: any) {
  let dropped = 0;
  const md = (pairs: [string, string][]) => `<qtimetadata>${pairs.map(([k, v]) => `<qtimetadatafield><fieldlabel>${k}</fieldlabel><fieldentry>${X(v)}</fieldentry></qtimetadatafield>`).join('')}</qtimetadata>`;
  const mat = (t: string) => `<material><mattext texttype="text/plain">${X(t)}</mattext></material>`;
  const items = (quiz.questions ?? []).map((q: any, i: number) => {
    const id = `${ident}_q${i + 1}`, w = String(q.points ?? 1);
    const fb = q.explanation ? `<itemfeedback ident="general_fb"><flow_mat><material><mattext texttype="text/plain">${X(q.explanation)}</mattext></material></flow_mat></itemfeedback>` : '';
    const choices = (opts: any[]) => `<render_choice>${opts.map((o: any) => `<response_label ident="${X(o.id)}">${mat(o.text)}</response_label>`).join('')}</render_choice>`;
    const score = (cond: string) => `<resprocessing><outcomes><decvar varname="SCORE" vartype="Decimal" minvalue="0" maxvalue="100"/></outcomes><respcondition continue="No"><conditionvar>${cond}</conditionvar><setvar action="Set" varname="SCORE">100</setvar></respcondition></resprocessing>`;
    switch (q.kind) {
      case 'SINGLE': case 'TRUE_FALSE': {
        const opts = q.kind === 'TRUE_FALSE' ? [{ id: 'true', text: 'Đúng' }, { id: 'false', text: 'Sai' }] : q.options;
        return `<item ident="${id}" title="${X(q.text.slice(0, 80))}"><itemmetadata>${md([['cc_profile', q.kind === 'TRUE_FALSE' ? 'cc.true_false.v0p1' : 'cc.multiple_choice.v0p1'], ['cc_weighting', w]])}</itemmetadata><presentation>${mat(q.text)}<response_lid ident="response1" rcardinality="Single">${choices(opts)}</response_lid></presentation>${score(`<varequal respident="response1">${X(q.correct[0])}</varequal>`)}${fb}</item>`;
      }
      case 'MULTIPLE':
        return `<item ident="${id}" title="${X(q.text.slice(0, 80))}"><itemmetadata>${md([['cc_profile', 'cc.multiple_response.v0p1'], ['cc_weighting', w]])}</itemmetadata><presentation>${mat(q.text)}<response_lid ident="response1" rcardinality="Multiple">${choices(q.options)}</response_lid></presentation>${score(`<and>${q.options.map((o: any) => q.correct.includes(o.id) ? `<varequal respident="response1">${X(o.id)}</varequal>` : `<not><varequal respident="response1">${X(o.id)}</varequal></not>`).join('')}</and>`)}${fb}</item>`;
      case 'FILL_BLANK':
        return `<item ident="${id}" title="${X(q.text.slice(0, 80))}"><itemmetadata>${md([['cc_profile', 'cc.fib.v0p1'], ['cc_weighting', w]])}</itemmetadata><presentation>${mat(q.text)}<response_str ident="response1" rcardinality="Single"><render_fib><response_label ident="answer1"/></render_fib></response_str></presentation>${score(q.correct.map((c: string) => `<varequal respident="response1" case="No">${X(c)}</varequal>`).join(''))}${fb}</item>`;
      case 'SHORT_ANSWER':
        return `<item ident="${id}" title="${X(q.text.slice(0, 80))}"><itemmetadata>${md([['cc_profile', 'cc.essay.v0p1'], ['cc_weighting', w]])}</itemmetadata><presentation>${mat(q.text)}<response_str ident="response1" rcardinality="Single"><render_fib><response_label ident="answer1" rshuffle="No"/></render_fib></response_str></presentation>${q.data?.sampleAnswer ? `<itemfeedback ident="solution"><solution><solutionmaterial>${mat(q.data.sampleAnswer)}</solutionmaterial></solution></itemfeedback>` : ''}${fb}</item>`;
      default: dropped++; return '';
    }
  }).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<questestinterop xmlns="http://www.imsglobal.org/xsd/ims_qtiasiv1p2"><assessment ident="${ident}" title="${X(title)}">${md([['cc_profile', 'cc.exam.v0p1'], ['qmd_assessmenttype', 'Examination'], ['cc_maxattempts', String(quiz.maxAttempts ?? 1)], ['qmd_timelimit', String(Math.round((quiz.timeLimitSec ?? 0) / 60))]])}
<section ident="root_section">${items}</section></assessment></questestinterop>`;
  return { xml, dropped };
}

// ─── Nhập ───
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, textNodeName: '#text', isArray: (n) => ['item', 'resource', 'file', 'dependency', 'response_label', 'respcondition', 'varequal', 'qtimetadatafield', 'string', 'section', 'mattext', 'itemfeedback', 'not'].includes(n) });
const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const txt = (x: any): string => (x === undefined || x === null ? '' : typeof x === 'object' ? String(x['#text'] ?? '') : String(x)).trim();

export interface CcImport {
  title: string; summary: string;
  sections: { title: string; lessons: { title: string; kind: 'TEXT' | 'QUIZ'; body: string; questions?: any[]; quiz?: { timeLimitSec?: number; maxAttempts?: number }; files: { name: string; data: Buffer }[] }[] }[];
  skipped: string[];
}

/** Chuyển HTML đơn giản sang văn bản Markdown giữ đoạn, tiêu đề, danh sách, liên kết; phần còn lại giữ nguyên HTML (bộ lọc sẽ làm sạch). */
function htmlBody(html: string) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return body.replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').trim();
}

export async function importCc(buf: Buffer): Promise<CcImport> {
  const { zip } = await loadZipSafely(buf, CC_LIMITS, 'Tệp không phải gói .imscc (zip) hợp lệ');
  for (const e of Object.values(zip.files)) if (!safePath((e as any).unsafeOriginalName ?? e.name) && !e.dir) throw new Error('Gói có đường dẫn không an toàn');
  const mf = zip.file('imsmanifest.xml');
  if (!mf) throw new Error('Không thấy imsmanifest.xml ở gốc gói');
  const m = parser.parse(await mf.async('string')).manifest;
  if (!m) throw new Error('imsmanifest.xml không hợp lệ');
  const lom = m.metadata?.lom?.general;
  const title = txt(arr(lom?.title?.string)[0]) || txt(m.organizations?.organization?.item?.title) || 'Khóa nhập từ Common Cartridge';
  const summary = txt(arr(lom?.description?.string)[0]).slice(0, 300);
  const resources = new Map<string, any>(arr<any>(m.resources?.resource).map((r) => [r['@identifier'], r]));
  const skipped: string[] = [];
  const read = async (p: string) => { const sp = safePath(decodeURIComponent(p)); const f = sp ? zip.file(sp) : null; return f ? f.async('nodebuffer') : null; };

  const lessonOf = async (it: any) => {
    const r = resources.get(it['@identifierref']);
    const t = txt(it.title) || 'Bài';
    if (!r) return null;
    const type = String(r['@type'] ?? '');
    const href = r['@href'] ?? arr<any>(r.file)[0]?.['@href'];
    if (type === 'webcontent') {
      if (!href) return null;
      const data = await read(href);
      if (!data) { skipped.push(`Thiếu tệp ${href}`); return null; }
      if (/\.html?$/i.test(href)) {
        // Tệp đi kèm (dependency): thành tài liệu đính kèm
        const files: { name: string; data: Buffer }[] = [];
        for (const d of arr<any>(r.dependency)) {
          const dr = resources.get(d['@identifierref']);
          const dh = dr?.['@href'] ?? arr<any>(dr?.file)[0]?.['@href'];
          const b = dh ? await read(dh) : null;
          if (b && !/\.html?$/i.test(dh)) files.push({ name: posix.basename(dh), data: b });
        }
        return { title: t, kind: 'TEXT' as const, body: htmlBody(data.toString('utf8')), files };
      }
      return { title: t, kind: 'TEXT' as const, body: '', files: [{ name: posix.basename(href), data }] };
    }
    if (/imswl_xmlv1p[123]/.test(type)) {
      const x = parser.parse((await read(arr<any>(r.file)[0]?.['@href'] ?? ''))?.toString('utf8') ?? '');
      const url = x?.webLink?.url?.['@href'];
      return { title: t, kind: 'TEXT' as const, body: url ? `[Mở tài liệu: ${t}](${url})` : '', files: [] };
    }
    if (/imsdt_xmlv1p[123]/.test(type)) {
      const x = parser.parse((await read(arr<any>(r.file)[0]?.['@href'] ?? ''))?.toString('utf8') ?? '');
      return { title: t, kind: 'TEXT' as const, body: `**Chủ đề thảo luận.** ${txt(x?.topic?.text)}`.replace(/<[^>]+>/g, ''), files: [] };
    }
    if (/imsqti_xmlv1p2\/imscc_xmlv1p[123]\/assessment/.test(type)) {
      const qx = await read(arr<any>(r.file)[0]?.['@href'] ?? '');
      if (!qx) return null;
      const { questions, quiz, dropped } = parseQti12(qx.toString('utf8'));
      if (dropped) skipped.push(`Bài kiểm tra "${t}": bỏ ${dropped} câu loại chưa hỗ trợ`);
      return { title: t, kind: 'QUIZ' as const, body: '', questions, quiz, files: [] };
    }
    skipped.push(`Bài "${t}": loại tài nguyên ${type} chưa hỗ trợ`);
    return null;
  };

  const org = arr<any>(m.organizations?.organization)[0];
  const root = arr<any>(org?.item)[0];
  const top = arr<any>(root?.item).length ? arr<any>(root.item) : arr<any>(org?.item);
  const sections: CcImport['sections'] = [];
  let loose: CcImport['sections'][number] | null = null;
  const flatten = async (it: any, out: any[]) => {
    if (it['@identifierref']) { const l = await lessonOf(it); if (l) out.push(l); }
    for (const c of arr<any>(it.item)) await flatten(c, out);
  };
  for (const it of top) {
    if (it['@identifierref']) {
      const l = await lessonOf(it);
      if (l) { if (!loose) { loose = { title: 'Chương 1', lessons: [] }; sections.push(loose); } loose.lessons.push(l); }
      continue;
    }
    const s = { title: txt(it.title) || `Chương ${sections.length + 1}`, lessons: [] as any[] };
    for (const c of arr<any>(it.item)) await flatten(c, s.lessons);
    if (s.lessons.length) sections.push(s);
  }
  if (!sections.length) throw new Error('Gói không có bài học nào đọc được');
  return { title, summary, sections, skipped };
}

function parseQti12(xml: string) {
  const x = parser.parse(xml);
  const a = x?.questestinterop?.assessment;
  const meta = (node: any) => Object.fromEntries(arr<any>(node?.qtimetadata?.qtimetadatafield).map((f) => [txt(f.fieldlabel), txt(f.fieldentry)]));
  const am = meta(a);
  const out: any[] = [];
  let dropped = 0;
  const items = arr<any>(a?.section).flatMap((s: any) => [...arr<any>(s.item), ...arr<any>(s.section).flatMap((ss: any) => arr<any>(ss.item))]);
  const mt = (n: any) => arr<any>(n?.material?.mattext).map(txt).join(' ').replace(/<[^>]+>/g, '').trim();
  for (const it of items) {
    const im = meta(it.itemmetadata);
    const prof = im.cc_profile ?? '';
    const pres = it.presentation ?? {};
    const text = mt(pres) || txt(it['@title']);
    const points = Number(im.cc_weighting) > 0 ? Number(im.cc_weighting) : 1;
    const conds = arr<any>(it.resprocessing?.respcondition);
    const good = conds.filter((c) => Number(txt(c.setvar)) > 0);
    const eq = (c: any) => [...arr<any>(c?.conditionvar?.varequal), ...arr<any>(c?.conditionvar?.and?.varequal)].map(txt);
    const explanation = arr<any>(it.itemfeedback).map((f) => mt(f.flow_mat) || mt(f.solution?.solutionmaterial)).filter(Boolean)[0] ?? '';
    const opts = arr<any>(pres.response_lid?.render_choice?.response_label).map((l) => ({ id: String(l['@ident']), text: mt(l) }));
    if (/multiple_choice|true_false/.test(prof) && opts.length) {
      const right = eq(good[0])[0];
      if (/true_false/.test(prof)) {
        const r = opts.find((o) => o.id === right);
        out.push({ kind: 'TRUE_FALSE', text, options: [], correct: [/^(true|đúng|dung|yes)$/i.test(r?.text ?? '') ? 'true' : 'false'], points, explanation, data: {} });
      } else out.push({ kind: 'SINGLE', text, options: opts, correct: right ? [right] : [], points, explanation, data: {} });
    } else if (/multiple_response/.test(prof) && opts.length) {
      out.push({ kind: 'MULTIPLE', text, options: opts, correct: eq(good[0]), points, explanation, data: {} });
    } else if (/fib/.test(prof)) {
      out.push({ kind: 'FILL_BLANK', text, options: [], correct: good.flatMap(eq), points, explanation, data: { ignoreAccents: false } });
    } else if (/essay/.test(prof)) {
      out.push({ kind: 'SHORT_ANSWER', text, options: [], correct: [], points, explanation, data: { sampleAnswer: arr<any>(it.itemfeedback).map((f) => mt(f.solution?.solutionmaterial)).filter(Boolean)[0] ?? '' } });
    } else dropped++;
  }
  const quiz = { timeLimitSec: Number(am.qmd_timelimit) > 0 ? Number(am.qmd_timelimit) * 60 : undefined, maxAttempts: Number(am.cc_maxattempts) > 0 ? Number(am.cc_maxattempts) : undefined };
  return { questions: out, quiz, dropped };
}
