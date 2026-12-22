import { passwordProblem } from './password.js';

describe('Mật khẩu', () => {
  it('nhận mật khẩu đủ dài, không phổ biến', () => {
    expect(passwordProblem('HocTot#2026')).toBeNull();
    expect(passwordProblem('MatKhau@123')).toMatch(/phổ biến/);
    expect(passwordProblem('ca-phe-sua-da-2026', { email: 'an@demo.vn', fullName: 'Nguyễn An' })).toBeNull();
  });
  it('từ chối mật khẩu ngắn, phổ biến, lặp một ký tự', () => {
    expect(passwordProblem('abc123')).toMatch(/8 ký tự/);
    expect(passwordProblem('12345678')).toMatch(/phổ biến/);
    expect(passwordProblem('Password123')).toMatch(/phổ biến/);
    expect(passwordProblem('aaaaaaaaaa')).toMatch(/phổ biến/);
  });
  it('từ chối mật khẩu chứa email hoặc họ tên', () => {
    expect(passwordProblem('quyet.dinh2026', { email: 'quyet.dinh@demo.vn' })).toMatch(/email/);
    expect(passwordProblem('nguyenvanan99', { email: 'x@y.vn', fullName: 'Nguyễn Văn An' })).toMatch(/họ tên/);
  });
});
