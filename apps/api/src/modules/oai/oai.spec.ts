import { describe, expect, it } from 'vitest';
import { decodeToken, encodeToken, envelope, esc, parseOaiDate, record, setSpec, slugFromOaiId } from './oai.js';

const course = { id: 'a', slug: 'python-co-ban', title: 'Python <cơ bản> & ứng dụng', summary: 'Học "Python"', instructor: 'Nguyễn Văn A', category: 'Lập trình & Dữ liệu', level: 'Cơ bản', updatedAt: new Date('2026-12-22T10:00:00.123Z') };

describe('OAI-PMH khóa học', () => {
  it('thoát ký tự XML và bỏ ký tự điều khiển', () => {
    expect(esc('a<b>&"c\u0001')).toBe('a&lt;b&gt;&amp;&quot;c');
  });
  it('setSpec bỏ dấu, chỉ chữ số và gạch dưới', () => {
    expect(setSpec('Lập trình & Dữ liệu')).toBe('lap_trinh_du_lieu');
    expect(setSpec('Đồ họa')).toBe('do_hoa');
    expect(setSpec('!!!')).toBe('khac');
  });
  it('bản ghi: dc:identifier đầu tiên là trang khóa học, datestamp theo giây', () => {
    const x = record('lms.truong.vn', 'https://lms.truong.vn', course);
    expect(x).toContain('<identifier>oai:lms.truong.vn:python-co-ban</identifier>');
    expect(x).toContain('<datestamp>2026-12-22T10:00:00Z</datestamp>');
    expect(x).toContain('<dc:identifier>https://lms.truong.vn/courses/python-co-ban</dc:identifier>');
    expect(x).toContain('Python &lt;cơ bản&gt; &amp; ứng dụng');
    expect(x.indexOf('<dc:title>')).toBeLessThan(x.indexOf('<dc:identifier>'));
  });
  it('định danh OAI chỉ nhận đúng host của mình', () => {
    expect(slugFromOaiId('lms.truong.vn', 'oai:lms.truong.vn:abc')).toBe('abc');
    expect(slugFromOaiId('lms.truong.vn', 'oai:khac.vn:abc')).toBeNull();
  });
  it('from/until nhận ngày hoặc giây, từ chối dạng khác', () => {
    expect(parseOaiDate('2026-12-22')?.toISOString()).toBe('2026-12-22T00:00:00.000Z');
    expect(parseOaiDate('2026-12-22', true)?.toISOString()).toBe('2026-12-22T23:59:59.000Z');
    expect(parseOaiDate('2026-12-22T10:00:00Z')?.toISOString()).toBe('2026-12-22T10:00:00.000Z');
    expect(parseOaiDate('2026-12-22T10:00:00.5Z')).toBeNull();
    expect(parseOaiDate('hom nay')).toBeNull();
  });
  it('resumptionToken không lưu trạng thái và khứ hồi được; token rác bị từ chối', () => {
    const t = encodeToken({ at: course.updatedAt, id: 'a', from: new Date('2026-01-01T00:00:00Z'), set: 'khac' });
    const d = decodeToken(t)!;
    expect(d.at.toISOString()).toBe(course.updatedAt.toISOString());
    expect(d.id).toBe('a'); expect(d.set).toBe('khac'); expect(d.until).toBeUndefined();
    expect(decodeToken('###')).toBeNull();
    expect(decodeToken(Buffer.from('{"a":"x","i":1}').toString('base64url'))).toBeNull();
  });
  it('phong bì có responseDate và request', () => {
    const x = envelope('https://x/oai', { verb: 'Identify' }, '<Identify/>', new Date('2026-12-23T00:00:00Z'));
    expect(x).toContain('<responseDate>2026-12-23T00:00:00Z</responseDate>');
    expect(x).toContain('<request verb="Identify">https://x/oai</request>');
  });
});
