import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import katex from 'katex';
import { randomBytes } from 'node:crypto';

/**
 * Hiển thị nội dung bài đọc. Giảng viên soạn Markdown (GFM: bảng, khối mã, danh sách); máy chủ chuyển sang HTML
 * rồi lọc qua danh sách thẻ cho phép, nên người soạn không chèn được mã chạy trên trình duyệt của người học.
 * Ảnh chỉ nhận từ kho ảnh của hệ thống (/api/content-images/...).
 */
const md = new Marked({ gfm: true, breaks: true });

const ALLOWED = {
  allowedTags: ['h2', 'h3', 'h4', 'p', 'br', 'strong', 'em', 'del', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'hr',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'input', 'sup', 'sub', 'kbd'],
  allowedAttributes: {
    a: ['href', 'title'], img: ['src', 'alt', 'title'], th: ['align'], td: ['align'], code: ['class'],
    input: ['type', 'checked', 'disabled'], ol: ['start'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: [] as string[] },
  allowedClasses: { code: [/^language-[\w-]+$/] },
  allowProtocolRelative: false,
  transformTags: {
    h1: 'h2', h5: 'h4', h6: 'h4',
    a: (tag: string, attribs: Record<string, string>) => ({ tagName: 'a', attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' } }),
    input: (tag: string, attribs: Record<string, string>) => ({ tagName: 'input', attribs: { type: 'checkbox', disabled: 'disabled', ...(attribs.checked !== undefined ? { checked: 'checked' } : {}) } }),
  },
  exclusiveFilter: (frame: any) => (frame.tag === 'img' && !/^\/api\/content-images\/[0-9a-f-]{36}$/.test(frame.attribs.src ?? '')) || (frame.tag === 'input' && frame.attribs.type !== 'checkbox'),
};
// Cho phép thêm loading/target/rel do chính bộ lọc gắn vào
(ALLOWED.allowedAttributes as any).a.push('target', 'rel');

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Văn bản thuần (bài soạn trước khi có Markdown): tách đoạn theo dòng trống, giữ xuống dòng. */
function plainToHtml(body: string) {
  return body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`).join('\n');
}

/**
 * Công thức toán: người soạn gõ LaTeX trong Markdown, `$...$` (trong dòng) và `$$...$$` (khối).
 * Thứ tự xử lý quan trọng: trích công thức ra trước khi `marked` chạy (marked phá `_`, `\`, `*` trong công thức),
 * để lại mã giữ chỗ, lọc HTML như cũ, rồi mới thay mã giữ chỗ bằng HTML do KaTeX dựng.
 * Phần KaTeX sinh ra không đi qua bộ lọc nhưng an toàn vì `trust: false` (chặn \href, \url, \includegraphics),
 * có giới hạn cỡ và số lần mở rộng macro, và chuỗi gốc khi lỗi được KaTeX tự thoát ký tự.
 * Mã giữ chỗ có nonce ngẫu nhiên mỗi lần nên người soạn không giả được.
 * Giá tiền như "$5 và $10" không bị coi là công thức: không có khoảng trắng sát dấu $, ký tự đóng không đứng trước chữ số.
 */
const MAX_FORMULAS = 200;
const MAX_FORMULA_LEN = 2000;
const CODE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/;
const DISPLAY = /\$\$([\s\S]+?)\$\$/g;
const INLINE = /(?<![\\$])\$(?![\s$])((?:\\.|[^$\n\\])+?)(?<![\s\\])\$(?!\d)/g;

export type MathOutput = 'htmlAndMathml' | 'mathml';

function renderTex(tex: string, displayMode: boolean, output: MathOutput): string {
  return katex.renderToString(tex, {
    displayMode, throwOnError: false, trust: false, strict: 'ignore', output,
    maxSize: 20, maxExpand: 1000, errorColor: '#b42318',
  });
}

export function extractMath(body: string) {
  const nonce = randomBytes(6).toString('hex');
  const formulas: { token: string; tex: string; display: boolean }[] = [];
  const put = (tex: string, display: boolean) => {
    const t = tex.trim();
    if (!t || t.length > MAX_FORMULA_LEN || formulas.length >= MAX_FORMULAS) return null;
    const token = `zqmath${nonce}n${formulas.length}z`;
    formulas.push({ token, tex: t, display });
    return token;
  };
  const text = body.split(CODE).map((seg, i) => {
    if (i % 2 === 1) return seg; // khối mã và mã trong dòng: giữ nguyên
    return seg
      .replace(DISPLAY, (m, tex: string) => put(tex, true) ?? m)
      .replace(INLINE, (m, tex: string) => put(tex, false) ?? m);
  }).join('');
  return { text, formulas };
}

/** `mathOutput: 'mathml'` cho gói xuất ra ngoài (Common Cartridge): không có CSS KaTeX đi kèm nên chỉ xuất MathML. */
export function renderBody(body: string, format: 'PLAIN' | 'MARKDOWN' | undefined, opts: { mathOutput?: MathOutput } = {}): string {
  if (!body) return '';
  if (format !== 'MARKDOWN') return plainToHtml(body);
  const { text, formulas } = extractMath(body);
  let html = sanitizeHtml(md.parse(text, { async: false }) as string, ALLOWED as any).trim();
  for (const f of formulas) html = html.replace(f.token, () => renderTex(f.tex, f.display, opts.mathOutput ?? 'htmlAndMathml'));
  return html;
}

/**
 * Văn bản ngắn có công thức (câu hỏi, đáp án, giải thích của bài kiểm tra): chữ thường được thoát ký tự, chỉ `$...$` và `$$...$$`
 * thành công thức KaTeX. Trả null khi không có công thức, để nơi gọi giữ nguyên chữ thuần.
 * Không có Markdown, không có HTML của người soạn nên không cần bộ lọc; phần HTML duy nhất là do KaTeX dựng (trust: false).
 */
export function renderInline(text: string | null | undefined): string | null {
  if (!text || !text.includes('$')) return null;
  const { text: t, formulas } = extractMath(text);
  if (!formulas.length) return null;
  let html = escape(t).replace(/\n/g, '<br>');
  for (const f of formulas) html = html.replace(f.token, () => renderTex(f.tex, f.display, 'htmlAndMathml'));
  return html;
}
