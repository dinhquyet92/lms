import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseCloudEvent, verifySignature } from './webhook.js';

const sign = (secret: string, t: number, body: string) => createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
const NOW = 1_800_000_000_000;
const t = NOW / 1000;
// Thân đúng định dạng UniLib gửi (docs/dac-ta/events.md mục 4.1)
const body = JSON.stringify({
  specversion: '1.0', id: '019b45c2-7f10-7c3e-9a51-2f6f0f4f8a11', type: 'vn.edu.unilib.readinglist.updated.v1', source: '/unilib/truong-a', tenant: 'truong-a',
  subject: 'courses/019b45c2-11aa-7d20-8d0e-6a1b1c9e0f42', time: '2026-12-25T02:00:00.000Z', datacontenttype: 'application/json',
  data: { courseCode: 'CS101', instanceIds: ['3f2a8f0e-0000-4000-8000-000000000001'] },
});
const S = 'whsec_abc123';

describe('chữ ký webhook UniLib', () => {
  it('nhận chữ ký đúng', () => {
    expect(verifySignature(`t=${t},v1=${sign(S, t, body)}`, Buffer.from(body), [S], NOW)).toBe(true);
  });
  it('nhận khi có hai v1 (đang xoay khoá) hoặc hai khoá bên nhận', () => {
    expect(verifySignature(`t=${t},v1=${sign('whsec_cu', t, body)},v1=${sign(S, t, body)}`, Buffer.from(body), [S], NOW)).toBe(true);
    expect(verifySignature(`t=${t},v1=${sign('whsec_cu', t, body)}`, Buffer.from(body), [S, 'whsec_cu'], NOW)).toBe(true);
  });
  it('từ chối: sai khoá, thân bị sửa, lệch giờ quá 5 phút, thiếu header, chưa đặt khoá, v1 không phải hex', () => {
    expect(verifySignature(`t=${t},v1=${sign('whsec_khac', t, body)}`, Buffer.from(body), [S], NOW)).toBe(false);
    expect(verifySignature(`t=${t},v1=${sign(S, t, body)}`, Buffer.from(body + ' '), [S], NOW)).toBe(false);
    expect(verifySignature(`t=${t - 301},v1=${sign(S, t - 301, body)}`, Buffer.from(body), [S], NOW)).toBe(false);
    expect(verifySignature(`t=${t + 301},v1=${sign(S, t + 301, body)}`, Buffer.from(body), [S], NOW)).toBe(false);
    expect(verifySignature(undefined, Buffer.from(body), [S], NOW)).toBe(false);
    expect(verifySignature(`t=${t},v1=${sign(S, t, body)}`, Buffer.from(body), [], NOW)).toBe(false);
    expect(verifySignature(`t=${t},v1=zzzz`, Buffer.from(body), [S], NOW)).toBe(false);
    expect(verifySignature(`t=abc,v1=${sign(S, t, body)}`, Buffer.from(body), [S], NOW)).toBe(false);
  });
});

describe('CloudEvents', () => {
  it('đọc sự kiện readinglist.updated thật', () => {
    const ev = parseCloudEvent(JSON.parse(body))!;
    expect(ev.type).toBe('vn.edu.unilib.readinglist.updated.v1');
    expect(ev.data.courseCode).toBe('CS101');
    expect(ev.time.toISOString()).toBe('2026-12-25T02:00:00.000Z');
  });
  it('từ chối thiếu id, sai phiên bản, time hỏng', () => {
    const e = JSON.parse(body);
    expect(parseCloudEvent({ ...e, id: '' })).toBeNull();
    expect(parseCloudEvent({ ...e, specversion: '0.3' })).toBeNull();
    expect(parseCloudEvent({ ...e, time: 'hôm qua' })).toBeNull();
    expect(parseCloudEvent(null)).toBeNull();
  });
});
