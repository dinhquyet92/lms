import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { exportCc, importCc, isPrivateHost, mathmlToTex, type CcCourse } from './cc.js';

const ref = (o: Partial<any> = {}) => ({ title: 'Giáo trình Giải tích', authors: ['Nguyễn Văn A'], year: '2020', source: 'rest', itemId: '0193e000-0000-7000-8000-000000000001', handle: '123456789/4', note: 'Đọc chương 2', required: true, missing: false, ...o });
const course = (refs: any[], body = 'Công thức $x^2$ và giá $5 và $10.'): CcCourse => ({
  title: 'Toán', summary: '', slug: 'toan',
  sections: [{ title: 'Chương 1', lessons: [{ id: 'l1', title: 'Bài 1', kind: 'TEXT', body, bodyFormat: 'MARKDOWN', resources: [], libraryRefs: refs }] }],
});
const read = async (buf: Buffer) => { const z = await JSZip.loadAsync(buf); const files: Record<string, string> = {}; for (const n of Object.keys(z.files)) if (!z.files[n].dir) files[n] = await z.files[n].async('string'); return files; };

describe('Common Cartridge: tài liệu thư viện số', () => {
  it('xuất thành liên kết web, không chép tệp, báo rõ trong danh sách cảnh báo', async () => {
    const { buffer, skipped } = await exportCc(course([ref()]), async () => Buffer.from(''), 'https://lms.example.vn', 'https://thuvien.example.vn');
    const f = await read(buffer);
    const link = Object.entries(f).find(([n]) => n.endsWith('lien-ket.xml'))!;
    expect(link[1]).toContain('href="https://thuvien.example.vn/handle/123456789/4"');
    expect(link[1]).toContain('[Bắt buộc] Giáo trình Giải tích');
    expect(link[1]).toContain('Đọc chương 2');
    expect(Object.keys(f).some((n) => /\.(pdf|docx?|pptx?)$/i.test(n))).toBe(false);
    expect(f['imsmanifest.xml']).toContain('Tài liệu thư viện số: Bài 1');
    expect(skipped.join('\n')).toMatch(/1 tài liệu thư viện số được xuất thành liên kết.*tệp không đi theo/);
  });
  it('không có địa chỉ công khai thì không xuất và nói rõ lý do; tài liệu đã mất thì bỏ', async () => {
    const a = await exportCc(course([ref()]), async () => Buffer.from(''), 'https://lms.example.vn', null);
    expect(Object.keys(await read(a.buffer)).some((n) => n.endsWith('lien-ket.xml'))).toBe(false);
    expect(a.skipped.join('\n')).toContain('LIBRARY_DSPACE_UI_URL');
    const b = await exportCc(course([ref({ missing: true })]), async () => Buffer.from(''), 'https://lms.example.vn', 'https://thuvien.example.vn');
    expect(b.skipped.join('\n')).toContain('không còn trên thư viện');
  });
  it('nhận biết địa chỉ nội bộ', () => {
    for (const u of ['http://localhost:4000', 'http://10.1.2.3', 'http://192.168.1.5/x', 'http://172.20.0.1', 'http://dspace', 'http://thuvien.local', 'http://127.0.0.1', 'khong-phai-url']) expect(isPrivateHost(u), u).toBe(true);
    for (const u of ['https://thuvien.example.vn', 'http://8.8.8.8', 'http://172.32.0.1']) expect(isPrivateHost(u), u).toBe(false);
  });
});

describe('Common Cartridge: công thức toán', () => {
  it('xuất MathML (không kèm HTML KaTeX) và nhập lại thành LaTeX', async () => {
    const { buffer } = await exportCc(course([]), async () => Buffer.from(''), 'https://lms.example.vn');
    const page = Object.entries(await read(buffer)).find(([n]) => n.endsWith('bai.html'))![1];
    expect(page).toContain('<math');
    expect(page).not.toContain('katex-html');
    expect(page).toContain('$5 và $10');
    const back = await importCc(buffer);
    const body = back.sections[0].lessons[0].body;
    expect(body).toContain('$x^2$');
    expect(body).not.toContain('<math');
  });
  it('mathmlToTex: khối và dòng; bỏ qua khi không có chú thích LaTeX', () => {
    const m = (d: string) => `<math xmlns="http://www.w3.org/1998/Math/MathML"${d}><semantics><mrow/><annotation encoding="application/x-tex">a &lt; b</annotation></semantics></math>`;
    expect(mathmlToTex(m(''))).toBe('$a < b$');
    expect(mathmlToTex(m(' display="block"'))).toContain('$$a < b$$');
    const plain = '<math><mi>x</mi></math>';
    expect(mathmlToTex(plain)).toBe(plain);
  });
});
