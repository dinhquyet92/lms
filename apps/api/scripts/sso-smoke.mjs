// Kiểm thử đầu-cuối đăng nhập một lần (OIDC) với một IdP giả lập chạy trong script (thay cho WSO2 khi chạy CI).
// Chạy: API khởi động với OIDC_ISSUER=http://127.0.0.1:4960, OIDC_CLIENT_ID=lms-ci, OIDC_CLIENT_SECRET=ci-oidc-secret-0123456789,
//       OIDC_MFA_AMR=totp, WEB_ORIGIN=http://localhost:3000, ADMIN_ORIGIN=http://localhost:3001 (xem .github/workflows/ci.yml),
//       rồi: node scripts/sso-smoke.mjs (sau smoke.mjs, trên dữ liệu mẫu vừa nạp)
// Thử với WSO2 Identity Server thật: xem docs/HUONG-DAN-CAI-DAT.md mục 9a.
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const API = process.env.API ?? 'http://127.0.0.1:4000';
const ISS = 'http://127.0.0.1:4960';
const CID = process.env.OIDC_CLIENT_ID ?? 'lms-ci';
const SECRET = process.env.OIDC_CLIENT_SECRET ?? 'ci-oidc-secret-0123456789';
const WEB = 'http://localhost:3000', ADM = 'http://localhost:3001';
if ((process.env.OIDC_ISSUER ?? '').replace(/\/+$/, '') !== ISS) {
  console.log(`Bỏ qua: API cần chạy với OIDC_ISSUER=${ISS} (IdP giả lập của script này)`);
  process.exit(0);
}
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── IdP giả lập: discovery, authorize, token, jwks, userinfo, end_session ───
const { privateKey, publicKey } = await generateKeyPair('RS256');
const other = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const codes = new Map(); // code -> { user, client_id, redirect_uri, challenge, nonce, used }
const idp = { next: null, sid: null, tokenCalls: 0, endSession: [] };
const signId = (claims, key = privateKey) => new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1', typ: 'JWT' }).setIssuer(ISS).setIssuedAt().setExpirationTime('5m').sign(key);
const server = createServer(async (req, res) => {
  const u = new URL(req.url, ISS);
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/.well-known/openid-configuration') return json(200, {
    issuer: ISS, authorization_endpoint: `${ISS}/authorize`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/jwks`,
    userinfo_endpoint: `${ISS}/userinfo`, end_session_endpoint: `${ISS}/logout`, id_token_signing_alg_values_supported: ['RS256'],
    backchannel_logout_supported: true, backchannel_logout_session_supported: true,
  });
  if (u.pathname === '/jwks') return json(200, { keys: [jwk] });
  if (u.pathname === '/authorize') {
    const q = Object.fromEntries(u.searchParams);
    const back = new URL(q.redirect_uri);
    if (idp.next?.error) { back.search = new URLSearchParams({ error: idp.next.error, state: q.state }).toString(); }
    else {
      const code = randomUUID();
      codes.set(code, { user: idp.next, client_id: q.client_id, redirect_uri: q.redirect_uri, challenge: q.code_challenge, method: q.code_challenge_method, nonce: q.nonce, scope: q.scope });
      back.search = new URLSearchParams({ code, state: q.state }).toString();
    }
    res.writeHead(302, { location: back.toString() }); return res.end();
  }
  if (u.pathname === '/token' && req.method === 'POST') {
    idp.tokenCalls++;
    let body = ''; for await (const c of req) body += c;
    const f = Object.fromEntries(new URLSearchParams(body));
    const [id, sec] = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':').map(decodeURIComponent);
    if (id !== CID || sec !== SECRET) return json(401, { error: 'invalid_client' });
    const c = codes.get(f.code);
    if (!c || c.used) return json(400, { error: 'invalid_grant', error_description: 'code đã dùng hoặc không có' });
    c.used = true;
    if (c.redirect_uri !== f.redirect_uri) return json(400, { error: 'invalid_grant', error_description: 'redirect_uri khác' });
    if (c.method !== 'S256' || createHash('sha256').update(f.code_verifier ?? '').digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE sai' });
    const usr = c.user;
    const claims = { sub: usr.sub, aud: CID, nonce: usr.badNonce ? 'khac' : c.nonce, sid: usr.sid ?? undefined, amr: usr.amr ?? ['BasicAuthenticator'], ...(usr.inIdToken ?? {}) };
    const idToken = await signId(claims, usr.badSig ? other.privateKey : privateKey);
    return json(200, { access_token: `at-${usr.sub}`, token_type: 'Bearer', expires_in: 3600, id_token: idToken });
  }
  if (u.pathname === '/userinfo') {
    const sub = (req.headers.authorization ?? '').replace(/^Bearer at-/, '');
    const usr = [...codes.values()].map((c) => c.user).reverse().find((x) => x?.sub === sub);
    return usr ? json(200, { sub, ...(usr.userinfo ?? {}) }) : json(401, { error: 'invalid_token' });
  }
  if (u.pathname === '/logout') { idp.endSession.push(Object.fromEntries(u.searchParams)); return json(200, { ok: true }); }
  json(404, {});
});
await new Promise((r) => server.listen(4960, '127.0.0.1', r));

// ─── Trình duyệt giả: giữ cookie theo nguồn, đi theo chuyển hướng giữa LMS và IdP ───
// Mỗi trình duyệt giả đi qua một IP riêng (API tin X-Forwarded-For từ proxy nội bộ, như sau Nginx), để không chạm giới hạn mỗi phút
let ipSeq = 10;
function browser() {
  const ip = `10.8.${Math.floor(ipSeq / 250)}.${ipSeq++ % 250}`;
  const jar = {}; // tên cookie -> giá trị (API ở một nguồn)
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const take = (r) => { for (const sc of r.headers.getSetCookie?.() ?? []) { const [kv] = sc.split(';'); const [k, ...v] = kv.split('='); const val = v.join('='); if (!val || /Expires=Thu, 01 Jan 1970/i.test(sc)) delete jar[k]; else jar[k] = val; } };
  // Đổi địa chỉ trang (http://localhost:3000/api/...) sang API (Next, Nginx bỏ tiền tố /api)
  const toApi = (url) => url.replace(/^http:\/\/localhost:300[01]\/api/, API);
  const get = async (url, headers = {}) => { const r = await fetch(toApi(url), { redirect: 'manual', headers: { cookie: cookie(), 'x-forwarded-for': ip, ...headers } }); take(r); return r; };
  /** Bấm nút đăng nhập SSO: đi qua IdP rồi về callback; trả địa chỉ cuối (trang LMS) */
  const sso = async (app = 'web', next, headers = {}) => {
    let r = await get(`${app === 'admin' ? ADM : WEB}/api/auth/sso/start?app=${app}${next ? `&next=${encodeURIComponent(next)}` : ''}`, headers);
    const steps = [r.headers.get('location')];
    for (let i = 0; i < 4 && r.status === 302; i++) {
      const loc = r.headers.get('location');
      if (!loc.startsWith(ISS) && !/\/api\/auth\/sso\//.test(loc)) return { final: loc, steps, status: r.status };
      r = await get(loc, headers); steps.push(r.headers.get('location'));
    }
    return { final: r.headers.get('location'), steps, status: r.status };
  };
  const api = async (method, path, body) => {
    const r = await fetch(API + path, { method, headers: { cookie: cookie(), 'x-forwarded-for': ip, 'x-lms-csrf': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    take(r);
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j };
  };
  return { jar, get, sso, api, me: async () => (await api('GET', '/auth/me')).body };
}
async function pwLogin(email, password = 'Demo@1234') {
  const b = browser(); const r = await b.api('POST', '/auth/login', { email, password });
  if (r.status !== 201) throw new Error('Đăng nhập lỗi ' + email + JSON.stringify(r.body));
  return b;
}
const b32d = (s) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const ch of s) bits += A.indexOf(ch).toString(2).padStart(5, '0'); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
const totp = (secret, offset = 0) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset)); const h = createHmac('sha1', b32d(secret)).update(c).digest(); const o = h[19] & 15; return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0'); };
const uniq = () => `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
const person = (o = {}) => { const id = uniq(); return { sub: `sub-${id}`, sid: `sid-${id}`, inIdToken: { email: `sso${id}@donvi.vn`, email_verified: true, given_name: 'Văn An', family_name: 'Nguyễn' }, ...o }; };
const backchannel = async (claims, key = privateKey) => {
  const t = await new SignJWT({ events: { 'http://schemas.openid.net/event/backchannel-logout': {} }, jti: randomUUID(), aud: CID, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1', typ: 'logout+jwt' }).setIssuer(ISS).setIssuedAt().setExpirationTime('2m').sign(key);
  return { token: t, res: await fetch(`${API}/auth/sso/backchannel-logout`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ logout_token: t }) }) };
};

console.log('1. Bật SSO, chuyển sang IdP với PKCE, state, nonce');
{
  const b = browser();
  ok((await b.api('GET', '/auth/sso')).body.enabled === true, 'trang đăng nhập biết SSO đang bật');
  const r = await b.get(`${WEB}/api/auth/sso/start?app=web&next=/courses`);
  const loc = new URL(r.headers.get('location'));
  ok(r.status === 302 && loc.origin === ISS && loc.pathname === '/authorize', 'chuyển sang trang đăng nhập của IdP');
  const q = Object.fromEntries(loc.searchParams);
  ok(q.response_type === 'code' && q.client_id === CID && q.code_challenge_method === 'S256' && q.code_challenge?.length === 43 && q.state && q.nonce && q.scope.split(' ').includes('openid'), 'yêu cầu có PKCE S256, state, nonce, scope openid', q);
  ok(q.redirect_uri === `${WEB}/api/auth/sso/callback`, 'địa chỉ quay về là /api/auth/sso/callback của trang học viên');
  ok(!!b.jar.lms_oidc_state, 'trình duyệt giữ cookie state (chống ép đăng nhập)');
}

console.log('2. Người mới: tự tạo tài khoản học viên, họ tên theo kiểu Việt');
const an = person();
{
  const b = browser(); idp.next = an;
  const r = await b.sso('web', '/courses');
  ok(r.final === `${WEB}/courses`, 'đăng nhập xong về đúng trang đang xem', r);
  const m = await b.me();
  ok(m.user?.email === an.inIdToken.email && m.user.role === 'LEARNER' && m.user.fullName === 'Nguyễn Văn An', 'tài khoản học viên mới, tên Nguyễn Văn An', m.user);
  ok(m.mfa?.ssoLinked === true && m.mfa.hasPassword === false && m.mfa.emailVerified === true, 'tài khoản đã gắn SSO, chưa có mật khẩu riêng, email đã xác minh', m.mfa);
  ok(!b.jar.lms_oidc_state, 'cookie state bị xóa sau khi dùng');
}

console.log('3. Lần sau: nhận ra theo sub dù email bên IdP đổi');
{
  const b = browser(); idp.next = { ...an, inIdToken: { ...an.inIdToken, email: `doi-${an.inIdToken.email}` } };
  await b.sso();
  ok((await b.me()).user?.email === an.inIdToken.email, 'vẫn vào đúng tài khoản cũ (gắn theo sub, không theo email)');
}

console.log('4. Gắn vào tài khoản có sẵn theo email IdP đã xác minh');
const gv = person({ inIdToken: { email: 'giangvien@demo.vn', email_verified: true } });
const hv = person({ inIdToken: { email: 'hocvien@demo.vn', email_verified: true, name: 'Trần Thu Hà' } });
{
  const b = browser(); idp.next = hv;
  await b.sso();
  const m = await b.me();
  ok(m.user?.email === 'hocvien@demo.vn' && m.mfa.hasPassword === true, 'gắn vào hocvien@demo.vn, mật khẩu cũ giữ nguyên', m);
  const pw = browser();
  ok((await pw.api('POST', '/auth/login', { email: 'hocvien@demo.vn', password: 'Demo@1234' })).status === 201, 'vẫn đăng nhập được bằng mật khẩu');
}

console.log('5. IdP không xác nhận email: không gắn, không tạo tài khoản');
{
  const b = browser(); idp.next = person({ inIdToken: { email: 'ketoan@demo.vn', email_verified: false } });
  const r = await b.sso();
  ok(r.final?.startsWith(`${WEB}/login?sso_error=no_email`), 'email chưa xác minh trùng tài khoản có sẵn: báo no_email', r.final);
  idp.next = person({ inIdToken: { email: `moi${uniq()}@donvi.vn`, email_verified: false } });
  const r2 = await browser().sso();
  ok(r2.final?.startsWith(`${WEB}/login?sso_error=no_email`), 'email mới chưa xác minh: không tự tạo tài khoản', r2.final);
  idp.next = person({ inIdToken: {}, userinfo: {} });
  const r3 = await browser().sso();
  ok(r3.final?.startsWith(`${WEB}/login?sso_error=no_email`), 'IdP không gửi email: báo no_email', r3.final);
}

console.log('6. Tài khoản tự đăng ký chưa xác minh email: SSO lấy lại, mật khẩu cũ bị bỏ');
{
  const email = `chiem${uniq()}@donvi.vn`;
  await browser().api('POST', '/auth/register', { email, fullName: 'Người chiếm trước', password: 'HocTot#2026' });
  const b = browser(); idp.next = person({ inIdToken: { email, email_verified: true, name: 'Chủ thật' } });
  await b.sso();
  const m = await b.me();
  ok(m.user?.email === email && m.mfa.hasPassword === false && m.mfa.emailVerified === true, 'chủ thật vào được, mật khẩu người đăng ký trước bị xóa', m.mfa);
  ok((await browser().api('POST', '/auth/login', { email, password: 'HocTot#2026' })).status === 401, 'mật khẩu của người đăng ký trước không dùng được nữa');
}

console.log('7. Một tài khoản không gắn hai người của cùng IdP');
{
  const b = browser(); idp.next = person({ inIdToken: { email: an.inIdToken.email, email_verified: true } });
  const r = await b.sso();
  ok(r.final?.startsWith(`${WEB}/login?sso_error=conflict`), 'email đã gắn sub khác: báo conflict', r.final);
  ok(!(await b.me()).user, 'không tạo phiên');
}

console.log('8. Chặn sai state, code dùng lại, chữ ký sai, nonce sai, IdP từ chối');
{
  const b = browser(); idp.next = an;
  const r = await b.get(`${WEB}/api/auth/sso/start?app=web`);
  const stranger = browser();
  const r1 = await stranger.get(r.headers.get('location'));
  const cb = await stranger.get(r1.headers.get('location'));
  ok(cb.headers.get('location')?.startsWith(`${WEB}/login?sso_error=state`), 'callback mở ở trình duyệt khác (không có cookie state): báo state', cb.headers.get('location'));
  ok(!(await stranger.me()).user, 'không tạo phiên khi state sai');
  // Lấy code hợp lệ, dùng một lần, rồi dùng lại
  const b2 = browser();
  const s = await b2.get(`${WEB}/api/auth/sso/start?app=web`);
  const back = (await b2.get(s.headers.get('location'))).headers.get('location');
  await b2.get(back);
  ok(!!(await b2.me()).user, 'lần đầu đăng nhập được');
  const b3 = browser();
  await b3.get(`${WEB}/api/auth/sso/start?app=web`);
  const st3 = new URL(back).searchParams.get('code');
  const replay = await b3.get(`${WEB}/api/auth/sso/callback?code=${st3}&state=${b3.jar.lms_oidc_state}`);
  ok(replay.headers.get('location')?.startsWith(`${WEB}/login?sso_error=idp`) && !(await b3.me()).user, 'code đã dùng bị IdP từ chối, LMS báo lỗi', replay.headers.get('location'));
  idp.next = { ...an, badSig: true };
  ok((await browser().sso()).final?.startsWith(`${WEB}/login?sso_error=idp`), 'id_token ký bằng khóa lạ bị từ chối');
  idp.next = { ...an, badNonce: true };
  ok((await browser().sso()).final?.startsWith(`${WEB}/login?sso_error=idp`), 'nonce không khớp bị từ chối');
  idp.next = { error: 'access_denied' };
  ok((await browser().sso('web', '/courses')).final === `${WEB}/login?sso_error=denied&next=%2Fcourses`, 'người dùng hủy ở IdP: báo denied, giữ trang định vào');
  idp.next = an;
  ok((await browser().sso('web', '//trang-la.vn/x')).final === `${WEB}/my-learning`, 'next trỏ sang trang khác bị bỏ, về Học của tôi');
}

console.log('9. Trang quản trị: chỉ nhân viên, chỉ qua tên miền quản trị');
{
  idp.next = an;
  const r = await browser().sso('admin');
  ok(r.final?.startsWith(`${ADM}/login?sso_error=learner`), 'học viên đăng nhập SSO trang quản trị: báo learner', r.final);
  const pub = await browser().get(`${ADM}/api/auth/sso/start?app=admin`, { 'x-lms-edge': 'public' });
  ok(pub.status === 404, 'mở SSO quản trị qua tên miền học viên: 404');
  idp.next = gv;
  const b = browser();
  const r2 = await b.sso('admin');
  ok(r2.final === `${ADM}/` && (await b.me()).user?.role === 'INSTRUCTOR', 'giảng viên vào trang quản trị bằng SSO', r2.final);
  ok((await b.api('GET', '/admin/courses')).status === 200, 'gọi được API quản trị');
}

console.log('10. Xác thực hai lớp: đã bật TOTP trên LMS thì vẫn nhập mã, trừ khi IdP báo đã qua MFA');
{
  const p = person();
  idp.next = p;
  const b = browser(); await b.sso();
  const setup = await b.api('POST', '/auth/totp/setup');
  ok((await b.api('POST', '/auth/totp/enable', { code: totp(setup.body.secret) })).status === 201, 'người dùng SSO bật TOTP');
  const c = browser(); idp.next = p;
  const r = await c.sso('web', '/courses');
  const m = /#mfa=([\w-]+)$/.exec(r.final ?? '');
  ok(r.final?.startsWith(`${WEB}/login?next=%2Fcourses#mfa=`) && m, 'về trang đăng nhập, vé bước 2 nằm sau dấu #', r.final);
  ok(!(await c.me()).user, 'chưa tạo phiên trước khi nhập mã');
  await sleep(1000);
  const t = await c.api('POST', '/auth/login/totp', { ticket: m?.[1], code: totp(setup.body.secret, 1) });
  ok(t.status === 201 && (await c.me()).mfa?.verified === true, 'nhập đúng mã: vào được, phiên đã xác thực hai lớp', t.body);
  const lo = await c.api('POST', '/auth/logout', { app: 'web' });
  ok(lo.body.ssoLogoutUrl?.startsWith(`${ISS}/logout?`), 'phiên mở sau bước TOTP vẫn là phiên SSO (đăng xuất chung được)', lo.body);
  const d = browser(); idp.next = { ...p, amr: ['pwd', 'totp'] };
  const r2 = await d.sso();
  const me2 = await d.me();
  ok(r2.final === `${WEB}/my-learning` && me2.user && me2.mfa.verified === true, 'IdP báo amr có totp (OIDC_MFA_AMR): không hỏi mã lần nữa', { f: r2.final, mfa: me2.mfa });
}

console.log('11. Đăng xuất chung (RP-Initiated Logout)');
{
  const b = browser(); idp.next = an;
  await b.sso();
  const r = await b.api('POST', '/auth/logout', { app: 'web' });
  const u = new URL(r.body.ssoLogoutUrl);
  ok(u.origin + u.pathname === `${ISS}/logout` && u.searchParams.get('client_id') === CID && u.searchParams.get('post_logout_redirect_uri') === `${WEB}/` && u.searchParams.get('id_token_hint')?.split('.').length === 3, 'trả địa chỉ đăng xuất IdP kèm id_token_hint và nơi quay về', r.body);
  ok(!(await b.me()).user, 'phiên LMS đã xóa');
  const adm = browser(); idp.next = gv;
  await adm.sso('admin');
  ok(new URL((await adm.api('POST', '/auth/logout', { app: 'admin' })).body.ssoLogoutUrl).searchParams.get('post_logout_redirect_uri') === `${ADM}/login`, 'đăng xuất ở trang quản trị: quay về trang đăng nhập quản trị');
  const pw = await pwLogin('hocvien@demo.vn');
  ok(!(await pw.api('POST', '/auth/logout', { app: 'web' })).body.ssoLogoutUrl, 'phiên đăng nhập bằng mật khẩu: không sang IdP');
}

console.log('12. Đăng xuất qua kênh sau (Back-Channel Logout)');
{
  const p = person();
  const b1 = browser(); idp.next = { ...p, sid: 'phien-1' }; await b1.sso();
  const b2 = browser(); idp.next = { ...p, sid: 'phien-2' }; await b2.sso();
  const r = await backchannel({ sub: p.sub, sid: 'phien-1' });
  ok(r.res.status === 200 && !(await b1.me()).user && !!(await b2.me()).user, 'IdP báo kết thúc phiên-1: chỉ phiên đó bị đăng xuất');
  const again = await fetch(`${API}/auth/sso/backchannel-logout`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ logout_token: r.token }) });
  ok(again.status === 400, 'logout_token gửi lại lần hai bị từ chối');
  ok((await backchannel({ sub: p.sub }, other.privateKey)).res.status === 400 && !!(await b2.me()).user, 'logout_token ký khóa lạ bị từ chối');
  ok((await backchannel({ sub: p.sub, nonce: 'x' })).res.status === 400, 'logout_token có nonce bị từ chối');
  ok((await backchannel({ sub: p.sub, events: {} })).res.status === 400, 'logout_token thiếu sự kiện backchannel-logout bị từ chối');
  ok((await backchannel({ sub: p.sub, aud: 'ung-dung-khac' })).res.status === 400, 'logout_token cho ứng dụng khác bị từ chối');
  // Người này còn đăng nhập bằng mật khẩu? Tài khoản SSO không có mật khẩu: thử với hocvien@demo.vn (đã gắn ở mục 4)
  const pw = await pwLogin('hocvien@demo.vn');
  const s1 = browser(); idp.next = hv; await s1.sso();
  ok((await backchannel({ sub: hv.sub })).res.status === 200 && !(await s1.me()).user && !!(await pw.me()).user, 'logout_token chỉ có sub: đăng xuất mọi phiên SSO, phiên mật khẩu giữ nguyên');
  ok((await backchannel({ sub: p.sub, sid: 'phien-2' })).res.status === 200 && !(await b2.me()).user, 'phiên-2 cũng đăng xuất khi IdP báo');
}

console.log('13. Quản trị gỡ liên kết SSO, xuất dữ liệu cá nhân có tài khoản SSO');
{
  const admin = await pwLogin('admin@demo.vn');
  const users = (await admin.api('GET', `/admin/users?q=${encodeURIComponent(an.inIdToken.email)}`)).body;
  const u = users.find((x) => x.email === an.inIdToken.email);
  ok(u?.ssoLinked === true, 'danh sách người dùng đánh dấu tài khoản đã gắn SSO');
  const b = browser(); idp.next = an; await b.sso();
  const exp = await b.api('GET', '/me/export');
  ok(Array.isArray(exp.body.ssoAccounts) && exp.body.ssoAccounts[0]?.subject === an.sub, 'dữ liệu xuất có tài khoản SSO đã gắn', Object.keys(exp.body ?? {}));
  ok((await admin.api('POST', `/admin/users/${u.id}/sso-unlink`, {})).body.removed === 1, 'quản trị gỡ liên kết');
  ok(!(await b.me()).user, 'phiên mở bằng SSO bị đăng xuất khi gỡ');
  ok((await admin.api('GET', `/admin/users?q=${encodeURIComponent(an.inIdToken.email)}`)).body.find((x) => x.id === u.id).ssoLinked === false, 'không còn đánh dấu SSO');
  const b2 = browser(); idp.next = an; await b2.sso();
  ok((await b2.me()).user?.id === u.id, 'lần đăng nhập SSO sau gắn lại theo email đã xác minh');
  const nonAdmin = await pwLogin('ketoan@demo.vn');
  ok((await nonAdmin.api('POST', `/admin/users/${u.id}/sso-unlink`, {})).status === 403, 'kế toán không gỡ được');
}

console.log('14. Mã sinh viên (OIDC_CODE_CLAIM) và nhóm IdP (OIDC_GROUP_ROLES)');
if (!process.env.OIDC_CODE_CLAIM) console.log('  (bỏ qua: API chưa đặt OIDC_CODE_CLAIM=student_code, OIDC_GROUP_ROLES="INSTRUCTOR=gv;ADMIN=root")');
else {
  const code = `SV${uniq()}`, e1 = `ma${uniq()}@donvi.vn`;
  const p1 = person({ inIdToken: { email: e1, email_verified: true, student_code: code, groups: ['gv'] } });
  const b1 = browser(); idp.next = p1; await b1.sso();
  const m1 = await b1.me();
  ok(m1.user?.email === e1, 'tự tạo tài khoản kèm mã sinh viên', m1);
  ok(m1.user?.role === 'INSTRUCTOR', 'nhóm gv nâng học viên mới lên giảng viên', m1.user);
  const admin = await pwLogin('admin@demo.vn');
  ok((await admin.api('POST', `/admin/users/${m1.user.id}/sso-unlink`, {})).body.removed === 1, 'gỡ liên kết để thử nối lại');
  const e2 = `ma2${uniq()}@donvi.vn`;
  const p2 = person({ inIdToken: { email: e2, email_verified: true, student_code: code } });
  const b2 = browser(); idp.next = p2; await b2.sso();
  ok((await b2.me()).user?.id === m1.user.id, 'sub mới, email khác, cùng mã: nối đúng tài khoản theo mã', await b2.me());
  const p3 = person({ inIdToken: { email: e1, email_verified: true, student_code: `KHAC${uniq()}` } });
  await admin.api('POST', `/admin/users/${m1.user.id}/sso-unlink`, {});
  const b3 = browser(); idp.next = p3; const r3 = await b3.sso();
  ok(r3.final?.startsWith(`${WEB}/login?sso_error=conflict`), 'email khớp nhưng mã khác tài khoản: báo conflict', r3.final);
  const b4 = browser(); idp.next = person({ inIdToken: { email: `khong-ma${uniq()}@donvi.vn`, email_verified: true } }); await b4.sso();
  ok(!!(await b4.me()).user, 'IdP không gửi mã: vẫn vào như trước (nối theo email, tự tạo)');
  const b5 = browser(); idp.next = person({ inIdToken: { email: `root${uniq()}@donvi.vn`, email_verified: true, groups: ['root'] } }); await b5.sso();
  ok((await b5.me()).user?.role === 'LEARNER', 'nhóm ánh xạ tới ADMIN bị bỏ qua, vẫn là học viên', (await b5.me()).user);
  const b6 = browser(); idp.next = person({ inIdToken: { email: `mm${uniq()}@donvi.vn`, email_verified: true, student_code: 'bad code!' } }); await b6.sso();
  ok(!!(await b6.me()).user, 'mã sai dạng bị bỏ qua, không làm hỏng đăng nhập');
}

server.close();
console.log(`\nKết quả SSO: ${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
