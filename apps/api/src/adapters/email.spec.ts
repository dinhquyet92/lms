import { maskSecrets } from './email.js';

describe('Bản sao thư', () => {
  it('che mã bí mật trong liên kết, giữ liên kết thường', () => {
    const t = 'Mở https://hocvien.example.vn/setup/Ab3dEfGh1jKlMnOpQrStUvWx_yz-0123 trong 1 giờ. Vào học: https://hocvien.example.vn/my-learning';
    expect(maskSecrets(t)).toBe('Mở https://hocvien.example.vn/setup/[đã che] trong 1 giờ. Vào học: https://hocvien.example.vn/my-learning');
    expect(maskSecrets('Xác minh: https://x.vn/verify-email/abcdefghijklmnopqrstuvwxyz012345')).toBe('Xác minh: https://x.vn/verify-email/[đã che]');
    expect(maskSecrets('Chứng chỉ https://x.vn/certificates/LMS-AB12-CD34')).toBe('Chứng chỉ https://x.vn/certificates/LMS-AB12-CD34');
  });
});
