import { afterEach, describe, expect, it } from 'vitest';
import { assertSafeUrl, isPrivateAddress, onPlatformHost, platformHosts } from './outbound.js';

describe('outbound (chặn gọi vào mạng nội bộ)', () => {
  afterEach(() => { delete process.env.LTI_ALLOW_INSECURE; });
  it('nhận ra địa chỉ nội bộ', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '113.160.92.202', '2001:4860:4860::8888']) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it('chỉ nhận https và địa chỉ công cộng', async () => {
    await expect(assertSafeUrl('http://moodle.example.edu/token')).rejects.toThrow(/https/);
    await expect(assertSafeUrl('https://127.0.0.1/jwks')).rejects.toThrow(/nội bộ/);
    await expect(assertSafeUrl('https://169.254.169.254/latest/meta-data')).rejects.toThrow(/nội bộ/);
    await expect(assertSafeUrl('https://user:pw@8.8.8.8/')).rejects.toThrow(/mật khẩu/);
    await expect(assertSafeUrl('https://8.8.8.8/x', ['moodle.example.edu'])).rejects.toThrow(/không thuộc nền tảng/);
    await expect(assertSafeUrl('https://8.8.8.8/x')).resolves.toBeInstanceOf(URL);
  });
  it('LTI_ALLOW_INSECURE chỉ nới cho máy lập trình', async () => {
    process.env.LTI_ALLOW_INSECURE = 'on';
    await expect(assertSafeUrl('http://127.0.0.1:4960/token')).resolves.toBeInstanceOf(URL);
  });
  it('địa chỉ dịch vụ trong id_token phải nằm trên máy của nền tảng', () => {
    const hosts = platformHosts({ issuer: 'https://moodle.truong.edu.vn', authLoginUrl: 'https://moodle.truong.edu.vn/auth', authTokenUrl: 'https://moodle.truong.edu.vn/token', jwksUrl: 'https://moodle.truong.edu.vn/certs' });
    expect(onPlatformHost('https://moodle.truong.edu.vn/mod/lti/services.php/2/lineitems', hosts)).toBe('https://moodle.truong.edu.vn/mod/lti/services.php/2/lineitems');
    expect(onPlatformHost('https://169.254.169.254/latest', hosts)).toBeNull();
    expect(onPlatformHost('http://moodle.truong.edu.vn/x', hosts)).toBeNull();
    expect(onPlatformHost(42, hosts)).toBeNull();
  });
});
