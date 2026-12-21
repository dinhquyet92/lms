import { describe, expect, it } from 'vitest';
import { renderBody } from './markdown.js';
import { normalizeToVtt, parseCues } from './captions.js';

describe('bài đọc Markdown', () => {
  it('dựng định dạng thường dùng', () => {
    const h = renderBody('## Tiêu đề\n\n**đậm** và *nghiêng*\n\n- một\n- hai\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconst a = 1;\n```', 'MARKDOWN');
    expect(h).toContain('<h2>Tiêu đề</h2>');
    expect(h).toContain('<strong>đậm</strong>');
    expect(h).toContain('<li>một</li>');
    expect(h).toContain('<table>');
    expect(h).toContain('<code class="language-js">');
  });
  it('chặn mã độc và ảnh ngoài hệ thống', () => {
    const h = renderBody('<script>alert(1)</script><img src=x onerror=alert(1)>[x](javascript:alert(1)) ![a](https://evil.example/a.png) <iframe src="https://x"></iframe>', 'MARKDOWN');
    expect(h).not.toMatch(/<script|onerror|<iframe|href="javascript|src="https:\/\/evil/i);
    expect(renderBody('[x](javascript:alert(1)) ![a](https://evil.example/a.png)', 'MARKDOWN')).not.toMatch(/href="javascript|<img/i);
    const ok = renderBody('![sơ đồ](/api/content-images/0193e000-0000-7000-8000-000000000001)', 'MARKDOWN');
    expect(ok).toContain('<img src="/api/content-images/0193e000-0000-7000-8000-000000000001" alt="sơ đồ"');
    expect(renderBody('[trang](https://example.vn)', 'MARKDOWN')).toContain('rel="noopener noreferrer nofollow"');
  });
  it('văn bản thuần giữ đoạn và xuống dòng, không chạy thẻ HTML', () => {
    expect(renderBody('Dòng 1\nDòng 2\n\n<b>Đoạn 2</b>', 'PLAIN')).toBe('<p>Dòng 1<br>Dòng 2</p>\n<p>&lt;b&gt;Đoạn 2&lt;/b&gt;</p>');
  });
});

describe('phụ đề', () => {
  it('đổi SRT sang WebVTT', () => {
    const { vtt, cues } = normalizeToVtt('1\r\n00:00:01,000 --> 00:00:03,500\r\nXin chào\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n<script>x</script>Tạm biệt\r\n');
    expect(cues).toHaveLength(2);
    expect(vtt.startsWith('WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nXin chào')).toBe(true);
    expect(vtt).not.toContain('<script>');
  });
  it('đọc WebVTT có tiêu đề và ghi chú, từ chối file rỗng', () => {
    expect(parseCues('WEBVTT\n\nNOTE ghi chú\n\n00:01.000 --> 00:02.000 align:start\n<v Giảng viên>Bắt đầu</v>\n')).toEqual([{ start: 1, end: 2, text: '<v Giảng viên>Bắt đầu</v>' }]);
    expect(() => normalizeToVtt('không phải phụ đề')).toThrow();
  });
});
