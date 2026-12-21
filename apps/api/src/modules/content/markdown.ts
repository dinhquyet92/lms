import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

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

export function renderBody(body: string, format: 'PLAIN' | 'MARKDOWN' | undefined): string {
  if (!body) return '';
  if (format !== 'MARKDOWN') return plainToHtml(body);
  return sanitizeHtml(md.parse(body, { async: false }) as string, ALLOWED as any).trim();
}
