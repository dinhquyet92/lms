/**
 * Kiểm tra mật khẩu mới: đủ dài, không nằm trong danh sách mật khẩu hay bị dò nhất,
 * không chứa email hay tên. Trả câu báo lỗi tiếng Việt, hoặc null nếu dùng được.
 */
const COMMON = new Set([
  '12345678', '123456789', '1234567890', '0123456789', '87654321', '11111111', '00000000', '88888888', '66666666', '99999999', '12341234', '11223344',
  '123123123', '147258369', '123456123', '12344321', '1qaz2wsx', 'qwertyui', 'qwerty123', 'qwertyuiop', 'asdfghjk', 'zxcvbnm1', '1q2w3e4r', '1q2w3e4r5t',
  'password', 'password1', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'iloveyou', 'abc12345', 'abcd1234', 'abcdefgh', 'a1234567', 'aa123456',
  'admin123', 'admin@123', 'administrator', 'welcome1', 'welcome123', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'trustno1', 'letmein1',
  'matkhau', 'matkhau1', 'matkhau123', 'matkhau@123', 'matkhaumoi', 'anhyeuem', 'anhyeuem1', 'emyeuanh', 'yeuemnhieu', 'vietnam1', 'vietnam123', 'hanoi123',
  'saigon123', 'hocvien123', 'demo1234', 'demo@1234', 'changeme', 'changeme1', 'test1234', 'test@123', 'khongbiet', 'zaq12wsx', 'qazwsxedc', 'asdf1234',
]);

export function passwordProblem(pw: string, who: { email?: string | null; fullName?: string | null } = {}): string | null {
  if (pw.length < 8) return 'Mật khẩu cần ít nhất 8 ký tự';
  if (pw.length > 128) return 'Mật khẩu dài tối đa 128 ký tự';
  const low = pw.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(pw)) return 'Mật khẩu này quá phổ biến, dễ bị dò. Hãy chọn mật khẩu khác';
  const local = (who.email ?? '').split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && low.includes(local)) return 'Mật khẩu không được chứa phần tên trong email';
  const name = (who.fullName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, '');
  const lowPlain = low.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (name.length >= 6 && lowPlain.includes(name)) return 'Mật khẩu không được chứa họ tên';
  return null;
}
