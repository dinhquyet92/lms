import { afterEach, describe, expect, it } from 'vitest';
import { amrIsMfa, codeFromClaims, roleFromGroups, oidcConfig, oidcConfigProblems, pkceChallenge, safeRelative } from './oidc.js';

const KEYS = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_SCOPES', 'OIDC_MFA_AMR', 'OIDC_JIT', 'ADMIN_ORIGIN'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });

describe('oidc', () => {
  it('tắt khi chưa đặt OIDC_ISSUER', () => {
    delete process.env.OIDC_ISSUER;
    expect(oidcConfig()).toBeNull();
    expect(oidcConfigProblems(true)).toEqual([]);
  });
  it('đọc cấu hình, bỏ dấu / cuối issuer, mặc định tự tạo tài khoản', () => {
    Object.assign(process.env, { OIDC_ISSUER: 'https://is.truong.vn/oauth2/token/', OIDC_CLIENT_ID: 'abc', OIDC_CLIENT_SECRET: 'x'.repeat(20), OIDC_MFA_AMR: 'TOTP, EmailOTP' });
    const c = oidcConfig()!;
    expect(c.issuer).toBe('https://is.truong.vn/oauth2/token');
    expect(c.discoveryUrl).toBe('https://is.truong.vn/oauth2/token/.well-known/openid-configuration');
    expect(c.jit).toBe(true);
    expect(c.mfaAmr).toEqual(['totp', 'emailotp']);
  });
  it('chạy thật: issuer phải https, đủ client id, secret, ADMIN_ORIGIN https', () => {
    Object.assign(process.env, { OIDC_ISSUER: 'http://is.truong.vn/oauth2/token', OIDC_CLIENT_ID: '', OIDC_CLIENT_SECRET: 'ngan', OIDC_SCOPES: 'email', ADMIN_ORIGIN: 'http://quantri' });
    const p = oidcConfigProblems(true).join('\n');
    for (const k of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_SCOPES', 'ADMIN_ORIGIN']) expect(p).toContain(k);
    Object.assign(process.env, { OIDC_ISSUER: 'https://is.truong.vn/oauth2/token', OIDC_CLIENT_ID: 'abc', OIDC_CLIENT_SECRET: 'x'.repeat(20), OIDC_SCOPES: 'openid email', ADMIN_ORIGIN: 'https://quantri.truong.vn' });
    expect(oidcConfigProblems(true)).toEqual([]);
  });
  it('amr chỉ tính là hai lớp khi có trong OIDC_MFA_AMR', () => {
    Object.assign(process.env, { OIDC_ISSUER: 'https://is/x', OIDC_MFA_AMR: 'totp' });
    const c = oidcConfig()!;
    expect(amrIsMfa(c, ['BasicAuthenticator', 'TOTP'])).toBe(true);
    expect(amrIsMfa(c, ['BasicAuthenticator'])).toBe(false);
    expect(amrIsMfa(c, 'totp')).toBe(false);
    process.env.OIDC_MFA_AMR = '';
    expect(amrIsMfa(oidcConfig()!, ['totp'])).toBe(false);
  });
  it('PKCE S256 theo RFC 7636 phụ lục B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('chỉ quay về đường dẫn trong cùng trang', () => {
    expect(safeRelative('/courses/a?b=1#c')).toBe('/courses/a?b=1#c');
    for (const bad of ['//trang-la.vn', '/\\trang-la.vn', 'https://trang-la.vn', 'courses', '', null, 5]) expect(safeRelative(bad)).toBeNull();
  });
});

describe('nối theo mã và nhóm', () => {
  const base = { OIDC_ISSUER: 'https://is/x', OIDC_CODE_CLAIM: 'student_code', OIDC_GROUP_ROLES: 'INSTRUCTOR=gv,giangvien;ACCOUNTANT=ketoan;ADMIN=root;LEARNER=x' };
  it('đọc mã sinh viên đúng dạng, bỏ dạng lạ', () => {
    Object.assign(process.env, base);
    const c = oidcConfig()!;
    expect(codeFromClaims(c, { student_code: ' 20210001 ' })).toBe('20210001');
    expect(codeFromClaims(c, { student_code: 'a b' })).toBeNull();
    expect(codeFromClaims(c, { student_code: 123 })).toBeNull();
    expect(codeFromClaims(c, {})).toBeNull();
    process.env.OIDC_CODE_CLAIM = '';
    expect(codeFromClaims(oidcConfig()!, { student_code: '1' })).toBeNull();
  });
  it('ánh xạ nhóm sang vai trò, không bao giờ ADMIN', () => {
    Object.assign(process.env, base);
    const c = oidcConfig()!;
    expect(Object.values(c.groupRoles)).not.toContain('ADMIN');
    expect(Object.values(c.groupRoles)).not.toContain('LEARNER');
    expect(roleFromGroups(c, { groups: ['GV'] })).toBe('INSTRUCTOR');
    expect(roleFromGroups(c, { groups: ['gv', 'ketoan'] })).toBe('ACCOUNTANT');
    expect(roleFromGroups(c, { groups: 'giangvien, khac' })).toBe('INSTRUCTOR');
    expect(roleFromGroups(c, { groups: ['root'] })).toBeNull();
    expect(roleFromGroups(c, {})).toBeNull();
  });
});
