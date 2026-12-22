import { describe, expect, it } from 'vitest';
import { cleanMediaError } from './transcode.js';

describe('lỗi chuyển mã trả cho giảng viên', () => {
  it('không lộ đường dẫn tạm trên máy chủ', () => {
    const m = cleanMediaError(new Error('Command failed: ffmpeg -i /tmp/lms-hls-AbC123/source\n/tmp/lms-hls-AbC123/source: Invalid data found when processing input'));
    expect(m).not.toMatch(/\/tmp/);
    expect(m).toMatch(/không phải video/);
  });
  it('quá thời gian', () => {
    expect(cleanMediaError(Object.assign(new Error('x'), { killed: true }))).toMatch(/quá thời gian/);
  });
  it('lỗi khác bỏ đường dẫn', () => {
    expect(cleanMediaError(new Error('EACCES open /var/lib/lms/storage/x/y.ts'))).not.toMatch(/\/var/);
  });
});
