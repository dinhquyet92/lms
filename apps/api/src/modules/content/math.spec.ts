import { describe, expect, it } from 'vitest';
import { renderBody, renderInline } from './markdown.js';
import { stripAnswers } from '../assessment/grade.js';

describe('công thức toán', () => {
  it('dựng công thức trong dòng và khối, giữ nguyên _ và \\ trong công thức', () => {
    const h = renderBody('Nghiệm $x_1 = \\frac{-b}{2a}$ của phương trình.\n\n$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$', 'MARKDOWN');
    expect(h).toContain('class="katex"');
    expect(h).toContain('katex-display');
    expect(h).toContain('<math');
    expect(h).not.toContain('zqmath');
  });
  it('giá tiền và khối mã không bị coi là công thức', () => {
    const h = renderBody('Giá $5 và $10 mỗi suất.\n\n`$a_b$` và\n\n```\n$x^2$\n```', 'MARKDOWN');
    expect(h).not.toContain('katex');
    expect(h).toContain('$5 và $10');
    expect(h).toContain('$x^2$');
  });
  it('không cho \\href, \\url, \\includegraphics và không lọt thẻ nguy hiểm', () => {
    const h = renderBody('$\\href{javascript:alert(1)}{x}$ $\\url{https://evil.example}$ $\\includegraphics{https://evil.example/a.png}$ $<img src=x onerror=alert(1)>$', 'MARKDOWN');
    // Chuỗi gốc có thể còn trong phần chú thích dưới dạng văn bản đã thoát; điều cần chặn là thẻ và thuộc tính thật.
    expect(h).not.toMatch(/<(a|img|script|iframe|svg)[\s>]|<[a-z][^>]*\s(href|src|on\w+)=/i);
    expect(h).toContain('&lt;img');
  });
  it('giới hạn độ dài, số công thức; macro đệ quy không treo', () => {
    expect(renderBody(`$${'x+'.repeat(1500)}y$`, 'MARKDOWN')).not.toContain('class="katex"');
    const t0 = Date.now();
    expect(typeof renderBody('$\\def\\a{\\a\\a}\\a$', 'MARKDOWN')).toBe('string');
    expect(Date.now() - t0).toBeLessThan(2000);
    const many = Array.from({ length: 300 }, (_, i) => `$a_${i}$`).join(' ');
    expect((renderBody(many, 'MARKDOWN').match(/class="katex"/g) ?? []).length).toBe(200);
  });
  it('không giả được mã giữ chỗ; bài văn bản thuần không dựng công thức', () => {
    expect(renderBody('zqmath0123456789abn0z $x$', 'MARKDOWN')).toContain('zqmath0123456789abn0z');
    expect(renderBody('$x^2$', 'PLAIN')).toBe('<p>$x^2$</p>');
  });
});

describe('công thức trong bài kiểm tra', () => {
  it('chữ không có công thức trả null, chữ có công thức dựng KaTeX và thoát ký tự lạ', () => {
    expect(renderInline('Giá $5 và $10')).toBeNull();
    expect(renderInline('Không có')).toBeNull();
    const h = renderInline('Cho <b>x</b> và $x^2$\nxuống dòng')!;
    expect(h).toContain('class="katex"');
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(h).not.toContain('<b>');
    expect(h).not.toContain('zqmath');
  });
  it('không lọt \\href hay thẻ nguy hiểm', () => {
    const h = renderInline('$\\href{javascript:alert(1)}{x}$ <img src=x onerror=alert(1)>')!;
    expect(h).not.toMatch(/<(a|img|script|iframe)[\s>]/i);
  });
  it('stripAnswers thêm html cho câu, đáp án, vế ghép chỉ khi có công thức, và không lộ đáp án đúng', () => {
    const [q] = stripAnswers([{ id: 'q1', kind: 'MATCHING', text: 'Ghép $a^2$', options: [{ id: 'r1', text: 'bình phương' }, { id: 'r2', text: '$\\sqrt{2}$' }], correct: [], data: { lefts: [{ id: 'l1', text: '$x_1$' }] }, points: 1 } as any]) as any[];
    expect(q.textHtml).toContain('katex');
    expect(q.options[0].html).toBeUndefined();
    expect(q.options[1].html).toContain('katex');
    expect(q.lefts[0].html).toContain('katex');
    expect(q.correct).toBeUndefined();
    const [p] = stripAnswers([{ id: 'q2', kind: 'SINGLE', text: 'Thường', options: [{ id: 'a', text: 'A' }], correct: ['a'], data: {}, points: 1 } as any]) as any[];
    expect(p.textHtml).toBeUndefined();
  });
});
