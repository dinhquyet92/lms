import { crc16ccitt, vietqrPayload } from './vietqr.js';

describe('VietQR', () => {
  it('CRC16-CCITT đúng với giá trị chuẩn', () => {
    expect(crc16ccitt('123456789')).toBe('29B1');
  });
  it('chuỗi có số tiền, nội dung không dấu và CRC ở cuối', () => {
    const p = vietqrPayload({ bankBin: '970436', accountNo: '0123456789', amountVnd: 990000n, addInfo: 'LMS261219000001 Đơn' });
    expect(p.startsWith('000201010212')).toBe(true);
    expect(p).toContain('5406990000');
    expect(p).toContain('LMS261219000001 Don');
    expect(p.slice(-8, -4)).toBe('6304');
    expect(crc16ccitt(p.slice(0, -4))).toBe(p.slice(-4));
  });
});
