// Kiểm thử đầu-cuối qua HTTP các luồng chính của bản demo.
// Chạy: node scripts/smoke.mjs   (API ở cổng 4000, worker đang chạy, dữ liệu mẫu vừa nạp bằng prisma db seed)
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { SignJWT, generateKeyPair, exportJWK, jwtVerify, createLocalJWKSet } from 'jose';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = process.env.API ?? 'http://127.0.0.1:4000';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(400); } return false; };

// Mỗi "người dùng" đi qua một địa chỉ IP riêng (API tin X-Forwarded-For từ proxy nội bộ, như khi đứng sau Nginx)
let ipSeq = 10;
function client(fixedIp) {
  let cookie = '';
  const ip = fixedIp ?? `10.9.${Math.floor(ipSeq / 250)}.${ipSeq++ % 250}`;
  const call = async (method, path, body, { csrf = true, raw = false, form } = {}) => {
    const headers = { cookie, 'x-forwarded-for': ip };
    if (csrf) headers['x-lms-csrf'] = '1';
    let payload;
    if (form) payload = form; else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(API + path, { method, headers, body: payload, redirect: 'manual' });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    if (raw) return r;
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j };
  };
  return {
    get: (p, o) => call('GET', p, undefined, o), post: (p, b, o) => call('POST', p, b ?? {}, o), patch: (p, b, o) => call('PATCH', p, b, o),
    put: (p, b, o) => call('PUT', p, b, o), del: (p, o) => call('DELETE', p, undefined, o),
  };
}
async function login(email, password = 'Demo@1234') {
  const c = client(); const r = await c.post('/auth/login', { email, password });
  if (r.status !== 201) throw new Error('Đăng nhập lỗi ' + email + JSON.stringify(r.body));
  return c;
}
/** Đăng ký không đăng nhập ngay: lấy liên kết xác minh trong hộp thư mô phỏng rồi mở, mở xong là đăng nhập. */
let mailAdmin = null;
async function verifyByMail(c, email) {
  mailAdmin ??= await login('admin@demo.vn');
  let m;
  await waitFor(async () => (m = (await mailAdmin.get(`/admin/mailbox?to=${encodeURIComponent(email)}`)).body.find((x) => /verify-email\//.test(x.body))), 20000);
  const tok = m?.body.match(/verify-email\/([A-Za-z0-9_-]+)/)?.[1];
  const r = tok ? await c.post(`/auth/verify-email/${tok}`) : { status: 0, body: 'không có thư xác minh' };
  if (r.status !== 201 || !r.body.signedIn) throw new Error('Xác minh email lỗi ' + email + JSON.stringify(r.body));
}
async function newLearner(name = 'Người học') {
  const c = client();
  const email = `t${Date.now()}${Math.floor(Math.random() * 1e4)}@demo.vn`;
  const r = await c.post('/auth/register', { email, fullName: name, password: 'HocTot#2026' });
  if (r.status !== 201 || !r.body.checkEmail) throw new Error('Đăng ký lỗi ' + JSON.stringify(r.body));
  await verifyByMail(c, email);
  c.email = email;
  return c;
}
/** Chuyển khoản: kế toán ghi nhận số tiền và mã giao dịch ngân hàng, quản trị duyệt. */
let bankSeq = 0;
async function payByTransfer(code) {
  const o = (await acc.get('/admin/orders?method=BANK_TRANSFER')).body.find((x) => x.code === code);
  const c1 = await acc.post(`/admin/orders/${o.id}/confirm-transfer`, { amountVnd: Number(o.totalVnd), bankRef: `FT${Date.now()}${bankSeq++}`, note: 'Đã đối chiếu sao kê' });
  const c2 = await admin.post(`/admin/orders/${o.id}/approve-transfer`);
  if (c1.status !== 201 || c2.status !== 201) throw new Error('Xác nhận chuyển khoản lỗi ' + JSON.stringify([c1.body, c2.body]));
  return o;
}
/**
 * Xem video theo thời gian thực: máy chủ chỉ tính đoạn đã xem khi vị trí tiến lên không nhanh hơn 2 lần thời gian trôi qua.
 * Gửi nhịp mỗi 3 giây, mỗi nhịp tiến 6 giây (tốc độ 2x), rồi đánh dấu hoàn thành kèm vị trí cuối.
 */
async function watchVideo(c, slug, lessonId, durationSec) {
  await c.post(`/learn/${slug}/lessons/${lessonId}/heartbeat`, { positionSec: 0 });
  let last;
  for (let p = 6; p < durationSec; p += 6) { await sleep(3000); last = await c.post(`/learn/${slug}/lessons/${lessonId}/heartbeat`, { positionSec: p }); }
  await sleep(3000);
  return { last, done: await c.post(`/learn/${slug}/lessons/${lessonId}/complete`, { positionSec: durationSec }) };
}
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

const anon = client();
const admin = await login('admin@demo.vn');
const acc = await login('ketoan@demo.vn');
const gv = await login('giangvien@demo.vn');

console.log('1. Danh mục, tìm kiếm tiếng Việt');
const cat = await anon.get('/courses');
ok(cat.body.length === 8 && !cat.body.some((c) => c.accessMode === 'PRIVATE'), 'danh mục công khai có 8 khóa, không có khóa riêng tư', cat.body.length);
const s1 = await anon.get('/courses?q=an%20toan%20thong%20tin');
ok(s1.body[0]?.slug === 'nhap-mon-an-toan-thong-tin', 'gõ không dấu "an toan thong tin" vẫn tìm ra khóa', s1.body.map((c) => c.slug));
const s2 = await anon.get('/courses?q=kubernets');
ok(s2.body.some((c) => c.slug === 'docker-va-kubernetes-co-ban'), 'gõ sai chính tả "kubernets" vẫn tìm ra nhờ trigram');
ok((await anon.get('/courses?price=free')).body.every((c) => c.accessMode === 'FREE'), 'lọc khóa miễn phí');
ok((await anon.get('/courses-facets')).body.categories.length >= 6, 'có bộ lọc theo lĩnh vực');
const detail = await anon.get('/courses/lap-trinh-nestjs-thuc-chien');
ok(detail.status === 200 && detail.body.outcomes.length > 0 && !JSON.stringify(detail.body).includes('mediaKey'), 'trang khóa học có mục tiêu, không lộ đường dẫn video');
ok(!JSON.stringify(detail.body).includes('Giám sát và ghi log'), 'bài đang soạn nháp chưa hiện cho người học');
ok((await anon.get('/courses/quy-trinh-noi-bo-abc')).status === 404, 'khóa riêng tư trả 404 khi chưa có quyền');
ok((await anon.post('/auth/register', { email: 'x@y.vn', fullName: 'X', password: 'abcdefgh' }, { csrf: false })).status === 403, 'thiếu header CSRF bị chặn');

console.log('2. Khóa miễn phí, video HLS mã hóa');
const u = await newLearner('Người học mới');
const SEC = 'nhap-mon-an-toan-thong-tin';
const pre = await u.get(`/learn/${SEC}`);
ok(pre.status === 200 && pre.body.preview === true && pre.body.sections.flatMap((s) => s.lessons).every((l) => l.locked === !l.isPreview),
  'chưa ghi danh: chỉ vào được chế độ học thử, bài không học thử bị khóa', pre.body);
const lockedLes = pre.body.sections.flatMap((s) => s.lessons).find((l) => l.locked);
ok((await u.get(`/learn/${SEC}/lessons/${lockedLes.id}`)).status === 403, 'chưa ghi danh thì không mở được bài không học thử');
ok((await u.post(`/courses/${SEC}/enroll-free`)).status === 201, 'ghi danh khóa miễn phí');
const learn = await u.get(`/learn/${SEC}`);
ok(learn.status === 200 && learn.body.total === 5, 'vào trang học, có 5 bài', learn.body.total);
const lessons = learn.body.sections.flatMap((s) => s.lessons);
const v1 = lessons.find((l) => l.kind === 'VIDEO');
const les = await u.get(`/learn/${SEC}/lessons/${v1.id}`);
ok(les.body.playlistUrl?.startsWith('/api/media/') && les.body.watermark === u.email, 'bài video có URL HLS có chữ ký và hình mờ email người học');
const master = await u.get(les.body.playlistUrl.replace('/api', ''));
ok(master.status === 200 && /RESOLUTION=640x360/.test(master.body) && /RESOLUTION=1280x720/.test(master.body), 'danh sách phát có 2 mức 360p và 720p', String(master.body).slice(0, 200));
const variantPath = '/media/' + String(master.body).split('\n').find((x) => x.includes('index.m3u8')).split('/media/')[1];
const variant = await u.get(variantPath);
ok(String(variant.body).includes('#EXT-X-KEY:METHOD=AES-128'), 'từng mức được mã hóa AES-128');
const keyPath = String(variant.body).match(/URI="([^"]+)"/)[1].replace('/api', '');
const key = await u.get(keyPath, { raw: true });
ok(key.status === 200 && (await key.arrayBuffer()).byteLength === 16, 'lấy được khóa giải mã khi có phiên và quyền');
ok((await anon.get(keyPath)).status === 401, 'không có phiên thì không lấy được khóa');
const other = await newLearner('Người khác');
ok((await other.get(keyPath)).status === 403, 'phiên của người khác không lấy được khóa');
ok((await anon.get(variantPath.replace(/t=[^&]+/, 't=bad'))).status === 403, 'URL sai chữ ký bị từ chối');
const seg = String(variant.body).split('\n').find((x) => x.endsWith('.ts') || x.includes('.ts?'));
ok((await u.get('/media/' + seg.split('/media/')[1], { raw: true })).status === 200, 'tải được đoạn video');
ok((await u.post(`/learn/${SEC}/lessons/${v1.id}/heartbeat`, { positionSec: 12 })).status === 201, 'gửi nhịp tiến độ xem');
ok((await u.get(`/learn/${SEC}/lessons/${v1.id}`)).body.positionSec === 12, 'mở lại bài thì xem tiếp từ giây 12');

console.log('3. Bài kiểm tra, chứng chỉ');
const quizL = lessons.find((l) => l.kind === 'QUIZ');
const vids = lessons.filter((x) => x.kind === 'VIDEO');
const notWatched = await u.post(`/learn/${SEC}/lessons/${vids[1].id}/complete`);
ok(notWatched.status === 400 && /ít nhất 90%/.test(notWatched.body.message), 'chưa xem đủ 90% video thì không đánh dấu hoàn thành được', notWatched.body);
const v1info = (await u.get(`/learn/${SEC}/lessons/${vids[1].id}`)).body;
ok(v1info.completion?.minWatchPercent === 90 && v1info.completion.watchedPercent === 0, 'bài video báo điều kiện hoàn thành và phần trăm đã xem', v1info.completion);
await u.post(`/learn/${SEC}/lessons/${vids[1].id}/heartbeat`, { positionSec: 0 });
const jump = await u.post(`/learn/${SEC}/lessons/${vids[1].id}/heartbeat`, { positionSec: 35 });
ok(jump.body.watchedPercent === 0, 'tua thẳng tới cuối video không được tính là đã xem', jump.body);
ok((await u.post(`/learn/${SEC}/lessons/${vids[1].id}/complete`, { positionSec: 36 })).status === 400, 'gửi vị trí cuối khi chưa xem cũng không hoàn thành được');
const watched = await Promise.all(vids.map((l) => watchVideo(u, SEC, l.id, l.durationSec)));
ok(watched.every((w) => w.done.status === 201), 'xem đủ theo thời gian thực thì đánh dấu hoàn thành được', watched.map((w) => [w.last?.body, w.done.body]));
for (const l of lessons.filter((x) => x.kind === 'TEXT')) await u.post(`/learn/${SEC}/lessons/${l.id}/complete`);
ok((await u.post(`/learn/${SEC}/lessons/${quizL.id}/complete`)).status === 400, 'bài kiểm tra không tự đánh dấu xong được');
const at1 = await u.post(`/learn/${SEC}/lessons/${quizL.id}/attempts`);
ok(at1.status === 201 && at1.body.questions.length === 3 && !JSON.stringify(at1.body.questions).includes('"correct"'), 'bắt đầu làm bài: 3 câu, không lộ đáp án');
ok((await u.post(`/learn/${SEC}/lessons/${quizL.id}/attempts`)).body.id === at1.body.id, 'mở tab thứ hai thì tiếp tục đúng lượt đang làm');
const wrong = Object.fromEntries(at1.body.questions.map((q) => [q.id, [q.options[0].id]]));
ok((await u.patch(`/learn/attempts/${at1.body.id}`, { answers: wrong })).status === 200, 'tự lưu câu trả lời');
const sub1 = await u.post(`/learn/attempts/${at1.body.id}/submit`, {});
ok(sub1.body.passed === false && sub1.body.questions[0].correct, 'nộp bài sai: không đạt, lúc này mới thấy đáp án', sub1.body.scorePercent);
const sub1b = await u.post(`/learn/attempts/${at1.body.id}/submit`, {});
ok(sub1b.body.scorePercent === sub1.body.scorePercent, 'nộp lại lần hai trả cùng kết quả');
const at2 = await u.post(`/learn/${SEC}/lessons/${quizL.id}/attempts`);
const right = Object.fromEntries(sub1.body.questions.map((q) => [q.id, q.correct]));
const sub2 = await u.post(`/learn/attempts/${at2.body.id}/submit`, { answers: right });
ok(sub2.body.passed === true && sub2.body.scorePercent === 100, 'nộp đúng hết: đạt 100%');
ok(await waitFor(async () => (await u.get('/me/certificates')).body.length === 1), 'worker cấp chứng chỉ khi hoàn thành khóa');
const cert = (await u.get('/me/certificates')).body[0];
ok(await waitFor(async () => (await anon.get(`/certificates/${cert.code}`)).body.hasPdf), 'chứng chỉ có PDF');
const pub = await anon.get(`/certificates/${cert.code}`);
ok(pub.status === 200 && pub.body.learnerName === 'Người học mới', 'ai cũng tra cứu được chứng chỉ bằng mã', pub.body);
const pdf = await anon.get(`/certificates/${cert.code}/pdf`, { raw: true });
ok(pdf.headers.get('content-type')?.includes('pdf') && (await pdf.arrayBuffer()).byteLength > 5000, 'tải được chứng chỉ PDF');
ok((await anon.get('/certificates/KHONG-CO-THAT')).status === 404, 'mã chứng chỉ giả trả 404');

console.log('4. Mua qua VNPay, hóa đơn điện tử');
const q = await u.post('/orders/quote', { courseSlug: 'quan-tri-du-an-agile', couponCode: 'GIAM20' });
ok(q.body.totalVnd === 1192000, 'mã GIAM20 giảm 20%: 1.490.000 thành 1.192.000', q.body);
const order = await u.post('/orders', { courseSlug: 'quan-tri-du-an-agile', method: 'VNPAY', couponCode: 'GIAM20', buyerCompany: 'Công ty TNHH Một Thành Viên', buyerTaxCode: '0101234567' });
ok(order.status === 201 && order.body.payUrl.includes('vnp_SecureHash='), 'tạo đơn và URL thanh toán có chữ ký', order.body);
const payQs = order.body.payUrl.split('?')[1];
ok(new URLSearchParams(payQs).get('vnp_Amount') === '119200000', 'vnp_Amount bằng số tiền nhân 100');
const before = await u.get(`/orders/${order.body.code}`);
ok(before.body.status === 'PENDING' && !before.body.accessGranted && before.body.expiresAt, 'trước khi trả: đơn chờ, có hạn thanh toán, chưa có quyền');
const mock = await u.post('/payments/vnpay/mock', { query: payQs, result: 'success' });
ok(mock.body.ipn?.RspCode === '00', 'IPN trả RspCode 00', mock.body);
ok(await waitFor(async () => (await u.get(`/orders/${order.body.code}`)).body.accessGranted), 'worker cấp quyền học từ outbox');
const retQs = mock.body.redirect.split('?')[1];
ok((await anon.get(`/payments/vnpay/ipn?${retQs}`)).body.RspCode === '02', 'IPN lặp lại trả 02, không xử lý lại');
const tampered = new URLSearchParams(retQs); tampered.set('vnp_Amount', '100');
ok((await anon.get(`/payments/vnpay/ipn?${tampered}`)).body.RspCode === '97', 'IPN bị sửa số tiền trả 97 (sai chữ ký)');
ok((await u.post('/orders', { courseSlug: 'quan-tri-du-an-agile', method: 'VNPAY' })).status === 409, 'đã có quyền thì không tạo đơn mua lại');
ok(await waitFor(async () => (await u.get(`/orders/${order.body.code}`)).body.invoice?.status === 'ISSUED'), 'worker xuất hóa đơn điện tử sau khi thanh toán');
const invs = await acc.get('/admin/invoices');
ok(invs.body.find((i) => i.order.code === order.body.code)?.buyerTaxCode === '0101234567', 'hóa đơn ghi tên và mã số thuế công ty');
ok((await u.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY', buyerTaxCode: '123' })).status === 400, 'mã số thuế sai định dạng bị từ chối');

console.log('5. Hoàn tiền thu hồi quyền học');
const paid = (await acc.get('/admin/orders?status=PAID')).body.find((o) => o.code === order.body.code);
ok((await u.post(`/admin/orders/${paid.id}/refund`, { reason: 'thử' })).status === 403, 'người học không tự hoàn tiền được');
ok((await acc.post(`/admin/orders/${paid.id}/refund`, { reason: 'Khách mua nhầm khóa' })).status === 201, 'kế toán hoàn tiền');
const agileAfter = await u.get('/learn/quan-tri-du-an-agile');
const agileLocked = agileAfter.body.sections?.flatMap((s) => s.lessons).find((l) => l.locked);
ok(agileAfter.body.preview === true && agileLocked && (await u.get(`/learn/quan-tri-du-an-agile/lessons/${agileLocked.id}`)).status === 403,
  'sau hoàn tiền thì mất quyền học (chỉ còn xem được bài học thử)', agileAfter.body);
ok((await acc.post(`/admin/orders/${paid.id}/refund`, { reason: 'lần hai' })).status === 409, 'không hoàn tiền hai lần');

console.log('6. VNPay báo hủy');
const u2 = await newLearner('Người hủy');
const o2 = await u2.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY' });
const m2 = await u2.post('/payments/vnpay/mock', { query: o2.body.payUrl.split('?')[1], result: 'cancel' });
ok(m2.body.ipn.RspCode === '00' && (await u2.get(`/orders/${o2.body.code}`)).body.status === 'CANCELLED', 'khách hủy: đơn chuyển sang Đã hủy, không cấp quyền');

console.log('7. Chuyển khoản có VietQR, kế toán xác nhận');
const o3 = await u2.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'BANK_TRANSFER' });
const o3d = await u2.get(`/orders/${o3.body.code}`);
ok(o3d.body.bank?.content === o3.body.code, 'nội dung chuyển khoản là mã đơn');
ok(o3d.body.bank?.qrDataUrl?.startsWith('data:image/png;base64,'), 'có mã VietQR để quét');
ok((await u2.get('/admin/orders')).status === 403, 'người học không vào được back-office');
const target = (await acc.get('/admin/orders?status=PENDING&method=BANK_TRANSFER')).body.find((x) => x.code === o3.body.code);
ok(!!target, 'kế toán thấy đơn chờ xác nhận');
const cfPath = `/admin/orders/${target.id}/confirm-transfer`;
const bank7 = `FT${Date.now()}`;
ok((await acc.post(cfPath, { note: 'Đã nhận tiền' })).status === 400, 'thiếu số tiền và mã giao dịch ngân hàng thì không xác nhận được');
ok((await acc.post(cfPath, { amountVnd: 100000, bankRef: bank7 })).status === 400, 'số tiền nhận khác số tiền đơn bị từ chối');
const cf7 = await acc.post(cfPath, { amountVnd: Number(target.totalVnd), bankRef: bank7, note: 'Đã đối chiếu sao kê' });
ok(cf7.status === 201 && cf7.body.status === 'AWAITING_APPROVAL', 'kế toán ghi nhận tiền về: chờ người thứ hai duyệt', cf7.body);
ok(!(await u2.get(`/orders/${o3.body.code}`)).body.accessGranted, 'chưa duyệt thì chưa mở khóa học');
ok((await acc.post(`/admin/orders/${target.id}/approve-transfer`)).status === 403, 'người ghi nhận không tự duyệt');
ok((await admin.post(`/admin/orders/${target.id}/approve-transfer`)).status === 201, 'một người khác (quản trị) duyệt');
ok((await acc.post(cfPath, { amountVnd: Number(target.totalVnd), bankRef: bank7 })).status === 409, 'xác nhận lần hai bị chặn');
ok(await waitFor(async () => (await u2.get(`/orders/${o3.body.code}`)).body.accessGranted), 'cấp quyền sau khi kế toán xác nhận');

console.log('8. Đối soát VNPay');
const rec = await acc.post('/admin/reconciliation', { date: new Date(Date.now()+7*3600e3-86400e3).toISOString().slice(0,10) });
const miss = rec.body.details?.find((d) => d.lmsStatus === 'EXPIRED');
ok(rec.status === 201 && miss?.lmsStatus === 'EXPIRED', 'đối soát phát hiện đơn VNPay đã trừ tiền nhưng LMS ghi hết hạn', rec.body);
ok((await acc.post(`/admin/orders/${miss.id}/resolve-from-gateway`)).status === 201, 'kế toán ghi nhận thanh toán theo kết quả tra cứu VNPay');
ok((await acc.post('/admin/reconciliation', { date: new Date(Date.now()+7*3600e3-86400e3).toISOString().slice(0,10) })).body.mismatched === 0, 'đối soát lại: không còn lệch');
ok((await acc.post(`/admin/orders/${miss.id}/resolve-from-gateway`)).status === 409, 'không ghi nhận hai lần');

console.log('9. Mã giảm giá 100%');
const u3 = await newLearner('Được tặng');
const o4 = await u3.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY', couponCode: 'TANG100' });
ok(o4.body.method === 'FREE_COUPON' && o4.body.payUrl === null, 'tổng 0 đồng: không qua cổng thanh toán');
ok(await waitFor(async () => (await u3.get(`/orders/${o4.body.code}`)).body.accessGranted), 'cấp quyền ngay');

console.log('10. Soạn khóa học, xuất bản theo phiên bản');
ok((await acc.post('/admin/courses', { title: 'Không được tạo' })).status === 403, 'kế toán không soạn khóa học được');
const nc = await gv.post('/admin/courses', { title: 'Git cho người mới bắt đầu' });
ok(nc.status === 201 && nc.body.slug === 'git-cho-nguoi-moi-bat-dau', 'giảng viên tạo khóa học, đường dẫn tự sinh không dấu', nc.body);
const cid = nc.body.id;
let draft = (await gv.get(`/admin/courses/${cid}`)).body;
const secId = draft.sections[0].id;
const l1 = await gv.post(`/admin/sections/${secId}/lessons`, { title: 'Git là gì', kind: 'TEXT' });
await gv.patch(`/admin/lessons/${l1.body.id}`, { body: 'Git lưu lịch sử thay đổi của mã nguồn.', durationSec: 300 });
await gv.patch(`/admin/courses/${cid}`, { accessMode: 'FREE', summary: 'Học Git trong một buổi', category: 'Lập trình' });
ok((await anon.get(`/courses/${nc.body.slug}`)).status === 404, 'chưa xuất bản thì người học chưa thấy');
const pubv1 = await gv.post(`/admin/courses/${cid}/publish`);
ok(pubv1.body.version === 1, 'xuất bản phiên bản 1');
ok((await anon.get(`/courses/${nc.body.slug}`)).body.sections[0].lessons.length === 1, 'người học thấy khóa với 1 bài');
const u5 = await newLearner('Học Git');
await u5.post(`/courses/${nc.body.slug}/enroll-free`);
await u5.post(`/learn/${nc.body.slug}/lessons/${l1.body.id}/complete`);
const l2 = await gv.post(`/admin/sections/${secId}/lessons`, { title: 'Commit và branch', kind: 'TEXT' });
await gv.patch(`/admin/lessons/${l1.body.id}`, { title: 'Git là gì và vì sao cần' });
ok((await u5.get(`/learn/${nc.body.slug}`)).body.total === 1, 'sửa bản nháp không ảnh hưởng người đang học');
ok((await gv.get('/admin/courses')).body.find((c) => c.id === cid).hasDraftChanges, 'danh sách đánh dấu có thay đổi chưa xuất bản');
ok((await gv.post(`/admin/courses/${cid}/publish`)).body.version === 2, 'xuất bản phiên bản 2');
const after2 = (await u5.get(`/learn/${nc.body.slug}`)).body;
ok(after2.total === 2 && after2.completed === 1 && after2.sections[0].lessons[0].title === 'Git là gì và vì sao cần', 'phiên bản mới có 2 bài, tiến độ cũ giữ nguyên');
const ql = await gv.post(`/admin/sections/${secId}/lessons`, { title: 'Kiểm tra nhanh', kind: 'QUIZ' });
const badQuiz = await gv.put(`/admin/lessons/${ql.body.id}/quiz`, { passPercent: 50, timeLimitSec: 300, maxAttempts: 2, questions: [{ kind: 'SINGLE', text: 'Lệnh nào tạo commit?', options: [{ id: 'a', text: 'git commit' }, { id: 'b', text: 'git push' }], correct: ['a', 'b'] }] });
ok(badQuiz.status === 400, 'câu một đáp án mà chọn hai đáp án đúng bị từ chối');
ok((await gv.put(`/admin/lessons/${ql.body.id}/quiz`, { passPercent: 50, timeLimitSec: 300, maxAttempts: 2, questions: [{ kind: 'SINGLE', text: 'Lệnh nào tạo commit?', options: [{ id: 'a', text: 'git commit' }, { id: 'b', text: 'git push' }], correct: ['a'] }] })).status === 200, 'lưu bài kiểm tra');
ok((await gv.del(`/admin/lessons/${l2.body.id}`)).status === 200, 'xóa bài trong bản nháp');

console.log('11. Tải video lên, chuyển mã HLS ở nền');
const dir = mkdtempSync(join(tmpdir(), 'lms-smoke-'));
const mp4 = join(dir, 'thu.mp4');
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mp4]);
const fdv = new FormData(); fdv.append('file', new Blob([readFileSync(mp4)]), 'bai-giang-thu.mp4');
const up = await gv.post('/admin/media', undefined, { form: fdv });
ok(up.status === 201 && up.body.status === 'UPLOADED', 'tải video lên', up.body);
ok(await waitFor(async () => (await gv.get(`/admin/media/${up.body.id}`)).body.status === 'READY', 30000), 'worker chuyển mã xong');
const ready = (await gv.get(`/admin/media/${up.body.id}`)).body;
ok(ready.durationSec === 4 && ready.renditions.length === 2, 'đọc được thời lượng 4 giây, có 2 mức chất lượng', ready);
const fdBad = new FormData(); fdBad.append('file', new Blob([Buffer.from('khong phai video')]), 'gia.mp4');
ok((await gv.post('/admin/media', undefined, { form: fdBad })).status === 400, 'file giả đuôi .mp4 bị ffprobe từ chối');
const vl = await gv.post(`/admin/sections/${secId}/lessons`, { title: 'Video demo', kind: 'VIDEO' });
await gv.patch(`/admin/lessons/${vl.body.id}`, { mediaAssetId: up.body.id, isPreview: true });
await gv.post(`/admin/courses/${cid}/publish`);
const vles = await u5.get(`/learn/${nc.body.slug}/lessons/${vl.body.id}`);
ok(vles.body.playlistUrl && vles.body.durationSec === 4, 'gắn video vào bài, xuất bản, người học xem được');

console.log('12. Ghi chú, hỏi đáp');
const note = await u.post(`/learn/${SEC}/lessons/${v1.id}/notes`, { body: 'Nhớ bật 2FA', positionSec: 10 });
ok(note.status === 201 && (await u.get(`/learn/${SEC}/lessons/${v1.id}/notes`)).body.length === 1, 'tạo ghi chú tại giây 10');
ok((await other.del(`/learn/notes/${note.body.id}`)).status === 404, 'người khác không xóa được ghi chú');
ok((await u.del(`/learn/notes/${note.body.id}`)).status === 200, 'xóa ghi chú của mình');
const qd = await u.post(`/learn/${SEC}/lessons/${v1.id}/discussions`, { body: 'Xác thực hai lớp nên dùng ứng dụng nào?' });
ok(qd.status === 201, 'đặt câu hỏi dưới bài học');
const pending = (await gv.get('/admin/discussions')).body.find((d) => d.id === qd.body.id);
ok(pending && !pending.answered, 'giảng viên thấy câu hỏi chưa trả lời');
await gv.post(`/admin/discussions/${qd.body.id}/reply`, { body: 'Dùng ứng dụng xác thực trên điện thoại là đủ.' });
const thread = (await u.get(`/learn/${SEC}/lessons/${v1.id}/discussions`)).body.find((d) => d.id === qd.body.id);
ok(thread.replies[0]?.isStaff === true, 'học viên thấy câu trả lời có đánh dấu giảng viên');

console.log('13. Phiên đăng nhập, dữ liệu cá nhân');
const ss = await u.get('/me/sessions');
ok(ss.body.length === 1 && ss.body[0].current, 'thấy phiên đăng nhập hiện tại');
const exp = await u.get('/me/export', { raw: true });
const expJson = await exp.json();
ok(expJson.user?.email === u.email && expJson.orders.length >= 1 && expJson.certificates.length === 1, 'tải toàn bộ dữ liệu cá nhân dạng JSON', Object.keys(expJson));
const dr = await u5.post('/me/delete-request');
ok(dr.status === 201, 'gửi yêu cầu xóa tài khoản');
const req = (await admin.get('/admin/data-requests')).body.find((r) => r.id === dr.body.id);
ok(req?.status === 'OPEN', 'quản trị thấy yêu cầu');
ok((await admin.post(`/admin/data-requests/${dr.body.id}/complete`)).status === 201, 'quản trị ẩn danh hóa tài khoản');
ok((await u5.get('/me/courses')).status === 401, 'phiên của tài khoản đã xóa hết hiệu lực');
ok((await client().post('/auth/login', { email: u5.email, password: 'HocTot#2026' })).status === 401, 'không đăng nhập lại được');
ok(!(await admin.get('/admin/users')).body.some((x) => x.email === u5.email), 'email thật không còn trong hệ thống');

console.log('14. Dự án doanh nghiệp: mã kích hoạt');
ok((await u3.post('/activate', { code: 'SAI-SAI-SAI-SAI' })).status === 400, 'mã sai bị từ chối');
const red = await u3.post('/activate', { code: 'abcd efgh jklm 2027' });
ok(red.status === 201 && red.body.courses.length === 2, 'nhập mã (không phân biệt hoa thường, dấu cách) được 2 khóa', red.body);
ok((await u3.get('/courses/quy-trinh-noi-bo-abc')).status === 200, 'giờ thấy được khóa riêng tư');
const u4 = await newLearner('Người thứ hai');
ok((await u4.post('/activate', { code: 'ABCD-EFGH-JKLM-2027' })).status === 409, 'mã đã dùng không dùng lại được');

console.log('15. Dự án doanh nghiệp: Excel, lời mời, báo cáo, phân quyền');
const pid = (await admin.get('/admin/projects')).body[0].id;
const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('x');
ws.addRow(['Email', 'Họ tên']); ws.addRow(['moi1@abc.vn', 'Nhân viên Một']); ws.addRow(['moi2@abc.vn', 'Nhân viên Hai']);
ws.addRow(['khong-hop-le', 'Sai']); ws.addRow(['nguyen.van.an@abc.vn', 'Đã có']);
const fd = new FormData(); fd.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'nguoi-hoc.xlsx');
const imp = await admin.post(`/admin/projects/${pid}/import`, undefined, { form: fd });
ok(imp.body.added === 2 && imp.body.alreadyMember === 1 && imp.body.errors.length === 1, 'nhập Excel: thêm 2, trùng 1, lỗi 1', imp.body);
const inv = await admin.post(`/admin/projects/${pid}/invite`, { emails: ['loimoi@abc.vn'] });
ok(inv.body.sent === 1, 'gửi lời mời qua email');
ok(await waitFor(async () => (await admin.get('/admin/mailbox')).body.some((m) => m.to === 'loimoi@abc.vn')), 'email lời mời có trong hộp thư mô phỏng');
const mail = (await admin.get('/admin/mailbox')).body.find((m) => m.to === 'moi1@abc.vn');
const setupToken = mail?.body.match(/setup\/([\w-]+)/)?.[1];
const nv = client();
ok((await nv.post(`/auth/setup/${setupToken}`, { password: 'HocTot#2026' })).status === 201, 'nhân viên nhập từ Excel đặt mật khẩu qua link email');
ok((await nv.get('/me/courses')).body.length === 2, 'và thấy 2 khóa của dự án');
const codes = await admin.post(`/admin/projects/${pid}/codes`, { count: 3 });
ok(codes.body.codes.length === 3 && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(codes.body.codes[0]), 'sinh 3 mã kích hoạt 16 ký tự');
const rep = await admin.get(`/admin/projects/${pid}/report`);
ok(rep.body.rows.length >= 9 && rep.body.courses.length === 2 && rep.body.summary.completedAll >= 1, 'báo cáo tiến độ nhóm', rep.body.summary);
const xl = await admin.get(`/admin/projects/${pid}/report.xlsx`, { raw: true });
ok(xl.status === 200 && xl.headers.get('content-type').includes('spreadsheetml'), 'xuất báo cáo Excel');
const mgr = await login('quanly@abc.vn');
ok((await mgr.get(`/admin/projects/${pid}/report`)).status === 200, 'quản lý đơn vị ABC xem được báo cáo dự án của mình');
ok((await mgr.post(`/admin/projects/${pid}/codes`, { count: 1 })).status === 403, 'quản lý đơn vị không sinh mã được');
ok((await mgr.get('/admin/orders')).status === 403, 'quản lý đơn vị không xem đơn hàng');
ok((await acc.get(`/admin/projects/${pid}/report`)).status === 403, 'kế toán không xem báo cáo dự án');
ok((await gv.get('/admin/orders')).status === 403, 'giảng viên không xem đơn hàng');
ok((await gv.get('/admin/users')).status === 403, 'giảng viên không quản lý người dùng');
const invMail = (await admin.get('/admin/mailbox')).body.find((m) => m.to === 'loimoi@abc.vn');
const invToken = invMail.body.match(/invite\/([\w-]+)/)[1];
ok((await u4.post(`/invites/${invToken}/accept`)).status === 403, 'người khác không dùng được lời mời');
const lm = client(); await lm.post('/auth/register', { email: 'loimoi@abc.vn', fullName: 'Người được mời', password: 'HocTot#2026' }); await verifyByMail(lm, 'loimoi@abc.vn');
ok((await lm.post(`/invites/${invToken}/accept`)).status === 201, 'đúng người: nhận lời mời, được cấp quyền');

console.log('16. Bảng điều khiển, nhật ký');
const dash = await admin.get('/admin/dashboard');
ok(dash.body.revenue30d.length === 30 && dash.body.topCourses.length === 5, 'tổng quan có doanh thu 30 ngày và khóa bán chạy');
const audit = (await admin.get('/admin/audit')).body;
ok(['order.refund', 'order.resolve_gateway', 'course.publish', 'privacy.delete_done'].every((a) => audit.some((x) => x.action === a)), 'nhật ký ghi lại hoàn tiền, đối soát, xuất bản, xóa dữ liệu');
ok((await anon.get('/docs-json', { raw: true })).status === 200, 'có tài liệu OpenAPI');

console.log('17. Các lỗi sửa ngày 20/12/2026');
// Video dài: chữ ký URL hết hạn sau 10 phút, trình phát xin chữ ký mới
const mt = await u.get(`/learn/${SEC}/lessons/${v1.id}/media-token`);
ok(mt.status === 200 && typeof mt.body.t === 'string', 'người học xin được chữ ký video mới');
const keyNew = await u.get(keyPath.replace(/t=[^&]+/, `t=${encodeURIComponent(mt.body.t)}`), { raw: true });
ok(keyNew.status === 200 && (await keyNew.arrayBuffer()).byteLength === 16, 'chữ ký mới dùng được để lấy khóa giải mã');
const v2 = lessons.find((l) => l.kind === 'VIDEO' && !l.isPreview);
ok((await other.get(`/learn/${SEC}/lessons/${v2.id}/media-token`)).status === 403, 'người chưa ghi danh không xin được chữ ký video của bài không học thử');

// Khóa giải mã video không còn nằm trong kho file
const { readdirSync } = await import('node:fs');
const walk = (d) => { try { return readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [e.name])); } catch { return []; } };
ok(!walk(join(process.cwd(), 'storage', 'hls')).includes('enc.key'), 'kho file không còn tệp khóa giải mã nào (khóa nằm trong cơ sở dữ liệu, đã mã hóa)');

// Tài khoản do đơn vị tạo sẵn: người lạ không đăng ký chiếm được
const thief = client();
const steal = await thief.post('/auth/register', { email: 'moi2@abc.vn', fullName: 'Người lạ', password: 'HocTot#2026' });
ok(steal.status === 201 && steal.body.checkEmail, 'đăng ký bằng email nhân viên đã nhập từ Excel: trả lời chung, không tạo được tài khoản', steal.body);
ok((await thief.get('/me/courses')).status === 401, 'người lạ không có phiên, không thấy khóa của dự án');
ok((await nv.post(`/auth/setup/${setupToken}`, { password: 'MatKhau@456' })).status === 400, 'liên kết đặt mật khẩu chỉ dùng một lần');

// Xóa bài trong bản nháp: chỉ ẩn đi, tiến độ người học giữ nguyên
const u6 = await newLearner('Học Git hai');
await u6.post(`/courses/${nc.body.slug}/enroll-free`);
await u6.post(`/learn/${nc.body.slug}/lessons/${l1.body.id}/complete`);
const beforeDel = (await u6.get(`/learn/${nc.body.slug}`)).body;
ok((await gv.del(`/admin/lessons/${l1.body.id}`)).status === 200, 'giảng viên xóa bài người học đã hoàn thành');
const afterDel = (await u6.get(`/learn/${nc.body.slug}`)).body;
ok(afterDel.completed === beforeDel.completed && afterDel.completed >= 1, 'tiến độ người học không mất khi xóa bài khỏi bản nháp', { beforeDel: beforeDel.completed, afterDel: afterDel.completed });
ok(!(await gv.get(`/admin/courses/${cid}`)).body.sections.flatMap((x) => x.lessons).some((l) => l.id === l1.body.id), 'bài đã xóa không còn trong bản nháp');
ok((await gv.patch(`/admin/lessons/${l1.body.id}`, { title: 'Sửa bài đã xóa' })).status === 404, 'không sửa được bài đã xóa');

// Giảng viên chỉ sửa khóa của mình
const gv2New = await newLearner('Giảng viên Hai');
const gv2Id = (await admin.get(`/admin/users?q=${encodeURIComponent(gv2New.email)}`)).body[0].id;
ok((await admin.patch(`/admin/users/${gv2Id}/role`, { role: 'INSTRUCTOR' })).status === 200, 'quản trị cấp vai trò giảng viên');
const gv2 = await login(gv2New.email, 'HocTot#2026'); // đổi vai trò thì phải đăng nhập lại
ok(!(await gv2.get('/admin/courses')).body.some((c) => c.id === cid), 'giảng viên khác không thấy khóa của người khác trong danh sách');
ok((await gv2.get(`/admin/courses/${cid}`)).status === 403, 'giảng viên khác không mở được trình soạn khóa của người khác');
ok((await gv2.patch(`/admin/courses/${cid}`, { title: 'Bị sửa trộm' })).status === 403, 'giảng viên khác không sửa được thông tin khóa');
ok((await gv2.post(`/admin/sections/${secId}/lessons`, { title: 'Chèn bài', kind: 'TEXT' })).status === 403, 'giảng viên khác không thêm bài được');
ok((await gv2.del(`/admin/lessons/${ql.body.id}`)).status === 403, 'giảng viên khác không xóa bài được');
ok((await gv2.post(`/admin/courses/${cid}/publish`)).status === 403, 'giảng viên khác không xuất bản được');
ok(!(await gv2.get('/admin/media')).body.some((m) => m.id === up.body.id), 'giảng viên khác không thấy video người khác tải lên');
const gv2Course = await gv2.post('/admin/courses', { title: 'Khóa của giảng viên hai' });
const gv2Sec = (await gv2.get(`/admin/courses/${gv2Course.body.id}`)).body.sections[0].id;
const gv2Les = await gv2.post(`/admin/sections/${gv2Sec}/lessons`, { title: 'Bài video', kind: 'VIDEO' });
ok((await gv2.patch(`/admin/lessons/${gv2Les.body.id}`, { mediaAssetId: up.body.id })).status === 403, 'không gắn được video của người khác vào bài');
ok((await gv.patch(`/admin/courses/${cid}`, { ownerId: gv2Id })).status === 403, 'giảng viên không tự đổi người phụ trách');
ok((await admin.patch(`/admin/courses/${cid}`, { ownerId: gv2Id })).status === 200, 'quản trị giao khóa cho giảng viên khác');
ok((await gv2.patch(`/admin/courses/${cid}`, { summary: 'Đã nhận bàn giao' })).status === 200 && (await gv.get(`/admin/courses/${cid}`)).status === 403, 'người phụ trách mới sửa được, người cũ hết quyền');

// Chạy thật (NODE_ENV=production): thiếu khóa bí mật hoặc dùng cổng giả lập mà không bật DEMO_MODE thì dừng ngay
const { spawnSync } = await import('node:child_process');
const boot = (env) => spawnSync(process.execPath, ['dist/main.js'], {
  env: { PATH: process.env.PATH, NODE_ENV: 'production', DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://x@127.0.0.1:1/x', PORT: '4999', DOTENV_CONFIG_PATH: '/nonexistent', ...env },
  encoding: 'utf8', timeout: 20000,
});
const strong = { MEDIA_SIGNING_SECRET: 'a'.repeat(64), MEDIA_MASTER_KEY: 'b'.repeat(64), VNPAY_HASH_SECRET: 'c'.repeat(32), WEB_ORIGIN: 'https://hocvien.example.vn' };
const b1 = boot({});
ok(b1.status !== 0 && /MEDIA_SIGNING_SECRET/.test(b1.stderr) && /MEDIA_MASTER_KEY/.test(b1.stderr) && /VNPAY_HASH_SECRET/.test(b1.stderr), 'chạy thật mà thiếu khóa bí mật: dừng ngay và nêu tên khóa thiếu', b1.stderr.slice(-300));
const b2 = boot({ ...strong, VNPAY_MODE: 'mock' });
ok(b2.status !== 0 && /DEMO_MODE/.test(b2.stderr), 'chạy thật với cổng VNPay giả lập mà không bật DEMO_MODE: dừng ngay', b2.stderr.slice(-300));
const b3 = boot({ ...strong, VNPAY_HASH_SECRET: 'demo-secret-change-me-0123456789abcdef', VNPAY_MODE: 'sandbox' });
ok(b3.status !== 0 && /VNPAY_HASH_SECRET/.test(b3.stderr), 'khóa bí mật còn là giá trị mẫu thì không khởi động', b3.stderr.slice(-300));

console.log('18. Học thử bài miễn phí (sửa ngày 20/12/2026)');
const AG = 'quan-tri-du-an-agile';
const tr = await newLearner('Người học thử');
ok((await anon.get(`/learn/${AG}`)).status === 401, 'khách chưa đăng nhập phải đăng nhập trước khi học thử');
const trOut = await tr.get(`/learn/${AG}`);
const trAll = trOut.body.sections?.flatMap((s) => s.lessons) ?? [];
const trFree = trAll.find((l) => l.isPreview);
const trLocked = trAll.filter((l) => l.locked);
ok(trOut.status === 200 && trOut.body.preview === true && trOut.body.completed === 0 && trOut.body.certificate === null
  && trFree && !trFree.locked && trLocked.length === trAll.length - trAll.filter((l) => l.isPreview).length,
  'khóa trả phí chưa mua: mục lục chế độ học thử, chỉ bài học thử mở', trOut.body);
const trLes = await tr.get(`/learn/${AG}/lessons/${trFree.id}`);
ok(trLes.status === 200 && trLes.body.preview === true && trLes.body.playlistUrl?.startsWith('/api/media/') && trLes.body.watermark === tr.email && trLes.body.positionSec === 0,
  'mở được bài học thử: có video có chữ ký, hình mờ email người xem', trLes.body);
const trMaster = await tr.get(trLes.body.playlistUrl.replace('/api', ''));
const trVarPath = '/media/' + String(trMaster.body).split('\n').find((x) => x.includes('index.m3u8')).split('/media/')[1];
const trVar = await tr.get(trVarPath);
const trKeyPath = String(trVar.body).match(/URI="([^"]+)"/)[1].replace('/api', '');
const trKey = await tr.get(trKeyPath, { raw: true });
ok(trKey.status === 200 && (await trKey.arrayBuffer()).byteLength === 16, 'người học thử lấy được khóa giải mã video bài học thử');
const trSeg = String(trVar.body).split('\n').find((x) => x.includes('.ts?'));
ok((await tr.get('/media/' + trSeg.split('/media/')[1], { raw: true })).status === 200, 'tải được đoạn video bài học thử');
ok((await other.get(trKeyPath)).status === 403, 'phiên người khác vẫn không dùng được URL đã ký cho người học thử');
ok((await tr.get(`/learn/${AG}/lessons/${trFree.id}/media-token`)).status === 200, 'người học thử xin được chữ ký mới cho video dài');
const trLockedVideo = trLocked.find((l) => l.kind === 'VIDEO');
ok((await tr.get(`/learn/${AG}/lessons/${trLockedVideo.id}`)).status === 403 && (await tr.get(`/learn/${AG}/lessons/${trLockedVideo.id}/media-token`)).status === 403,
  'bài không học thử vẫn bị chặn, kể cả xin chữ ký video');
ok((await tr.post(`/learn/${AG}/lessons/${trFree.id}/heartbeat`, { positionSec: 5 })).status === 403, 'học thử không ghi nhịp tiến độ');
ok((await tr.post(`/learn/${AG}/lessons/${trFree.id}/complete`)).status === 403, 'học thử không đánh dấu hoàn thành được');
ok((await tr.get(`/learn/${AG}/lessons/${trFree.id}/notes`)).status === 403 && (await tr.get(`/learn/${AG}/lessons/${trFree.id}/discussions`)).status === 403,
  'học thử không có ghi chú, hỏi đáp');
const trQuiz = trLocked.find((l) => l.kind === 'QUIZ');
ok((await tr.post(`/learn/${AG}/lessons/${trQuiz.id}/attempts`)).status === 403, 'học thử không làm được bài kiểm tra');
ok((await tr.get(`/courses/${AG}`)).body.hasAccess === false && !(await tr.get('/me/courses')).body.some((c) => c.slug === AG),
  'học thử không tạo ghi danh, khóa không hiện trong Học của tôi');
// Giảng viên bỏ đánh dấu học thử và xuất bản: bài đóng lại ngay
const agId = (await tr.get(`/courses/${AG}`)).body.id;
const agDraft = (await admin.get(`/admin/courses/${agId}`)).body;
const agDraftLes = agDraft.sections.flatMap((s) => s.lessons).find((l) => l.id === trFree.id);
await admin.patch(`/admin/lessons/${agDraftLes.id}`, { isPreview: false });
await admin.post(`/admin/courses/${agId}/publish`);
ok((await tr.get(`/learn/${AG}/lessons/${trFree.id}`)).status === 403 && (await tr.get(`/learn/${AG}`)).status === 403,
  'bỏ đánh dấu học thử rồi xuất bản: bài đóng lại, khóa không còn bài học thử thì không vào được');
ok((await tr.get(trKeyPath)).status === 403, 'URL đã ký trước đó cũng không lấy được khóa nữa');
await admin.patch(`/admin/lessons/${agDraftLes.id}`, { isPreview: true });
await admin.post(`/admin/courses/${agId}/publish`);
ok((await tr.get(`/learn/${AG}/lessons/${trFree.id}`)).status === 200, 'đánh dấu lại và xuất bản: bài mở lại cho người học thử');
// Khóa riêng của đơn vị: không có học thử, kể cả khi bài được đánh dấu
const prv = (await admin.get('/admin/courses')).body.find((c) => c.slug === 'quy-trinh-noi-bo-abc');
const prvLes = (await admin.get(`/admin/courses/${prv.id}`)).body.sections[0].lessons[0];
await admin.patch(`/admin/lessons/${prvLes.id}`, { isPreview: true });
await admin.post(`/admin/courses/${prv.id}/publish`);
ok((await tr.get('/learn/quy-trinh-noi-bo-abc')).status === 403 && (await tr.get(`/learn/quy-trinh-noi-bo-abc/lessons/${prvLes.id}`)).status === 403,
  'khóa riêng của đơn vị không mở bài học thử cho người ngoài');
await admin.patch(`/admin/lessons/${prvLes.id}`, { isPreview: false });
await admin.post(`/admin/courses/${prv.id}/publish`);
// Mua xong: chuyển từ học thử sang học thật, tiến độ được ghi
const trOrder = await tr.post('/orders', { courseSlug: AG, method: 'VNPAY' });
await tr.post('/payments/vnpay/mock', { query: trOrder.body.payUrl.split('?')[1], result: 'success' });
ok(await waitFor(async () => (await tr.get(`/learn/${AG}`)).body.preview === false), 'mua xong: vào học đầy đủ, không còn chế độ học thử');
ok((await tr.post(`/learn/${AG}/lessons/${trFree.id}/heartbeat`, { positionSec: 0 })).status === 201 && (await tr.get(`/learn/${AG}/lessons/${trFree.id}`)).body.completion?.watchedPercent === 0,
  'sau khi mua thì ghi được tiến độ xem');

console.log('19. Học liệu: Markdown, ảnh, tài liệu đính kèm, phụ đề, sắp xếp, nhật ký xAPI');
const form = (name, data, type, extra = {}) => { const f = new FormData(); f.append('file', new Blob([data], type ? { type } : {}), name); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };
// Mục 16 đã giao khóa Git cho giảng viên khác: giao lại cho giảng viên mẫu để soạn tiếp
const gvId = (await admin.get('/admin/users')).body.find((x) => x.email === 'giangvien@demo.vn').id;
await admin.patch(`/admin/courses/${cid}`, { ownerId: gvId });
const mdL = await gv.post(`/admin/sections/${secId}/lessons`, { title: 'Bài đọc có định dạng', kind: 'TEXT' });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const img = await gv.post('/admin/content-images', undefined, { form: form('so-do.png', png, 'image/png') });
ok(img.status === 201 && img.body.url.startsWith('/api/content-images/'), 'tải ảnh chèn vào bài đọc', img.body);
ok((await gv.post('/admin/content-images', undefined, { form: form('anh.png', '<svg onload="alert(1)"></svg>', 'image/png') })).status === 400, 'file giả làm ảnh bị từ chối');
const imgGet = await anon.get(img.body.url.replace('/api', ''), { raw: true });
ok(imgGet.status === 200 && imgGet.headers.get('content-type') === 'image/png' && imgGet.headers.get('x-content-type-options') === 'nosniff', 'ảnh xem được qua đường dẫn của hệ thống');
const mdBody = `## Lệnh cơ bản\n\n**git init** tạo kho mới.\n\n| Lệnh | Việc |\n|---|---|\n| git add | đưa vào vùng chờ |\n\n${img.body.markdown}\n\n<script>alert(1)</script>\n\n[Tài liệu Git](https://git-scm.com)`;
const prv2 = await gv.post('/admin/markdown/preview', { body: mdBody });
ok(prv2.body.html.includes('<h2>Lệnh cơ bản</h2>') && prv2.body.html.includes('<table>') && !prv2.body.html.includes('<script') && prv2.body.html.includes('rel="noopener noreferrer nofollow"'),
  'xem trước Markdown: có tiêu đề, bảng, liên kết an toàn, đã lọc mã độc', prv2.body);
ok((await gv.patch(`/admin/lessons/${mdL.body.id}`, { body: mdBody, bodyFormat: 'MARKDOWN', minReadSec: 2 })).status === 200, 'lưu bài đọc Markdown với thời gian đọc tối thiểu 2 giây');
const res1 = await gv.post(`/admin/lessons/${mdL.body.id}/resources`, undefined, { form: form('Bài tập Git.pdf', '%PDF-1.4\n% bai tap\n', 'application/pdf', { title: 'Bài tập thực hành' }) });
ok(res1.status === 201 && res1.body.filename === 'Bài tập Git.pdf' && res1.body.title === 'Bài tập thực hành', 'đính kèm tài liệu PDF, giữ tên file tiếng Việt', res1.body);
ok((await gv.post(`/admin/lessons/${mdL.body.id}/resources`, undefined, { form: form('trang.html', '<html><script>x</script>') })).status === 400, 'không nhận file HTML làm tài liệu');
ok((await gv.post(`/admin/lessons/${ql.body.id}/resources`, undefined, { form: form('a.pdf', '%PDF-1.4') })).status === 400, 'bài kiểm tra không đính kèm tài liệu');
const sec2 = await gv.post(`/admin/courses/${cid}/sections`, { title: 'Chương thực hành' });
ok((await gv.post(`/admin/lessons/${mdL.body.id}/move-to`, { sectionId: sec2.body.id })).status === 201, 'chuyển bài sang chương khác');
ok((await gv.post(`/admin/sections/${sec2.body.id}/move`, { dir: 'up' })).status === 201, 'đưa chương lên trước');
const dr2 = (await gv.get(`/admin/courses/${cid}`)).body;
ok(dr2.sections[0].id === sec2.body.id && dr2.sections[0].lessons[0].id === mdL.body.id && dr2.sections[0].lessons[0].resources.length === 1, 'bản nháp: chương mới đứng đầu, có bài và tài liệu đính kèm');
const foreignSec = (await admin.get(`/admin/courses/${(await admin.get('/admin/courses')).body.find((c) => c.id !== cid).id}`)).body.sections[0].id;
ok((await admin.post(`/admin/lessons/${mdL.body.id}/move-to`, { sectionId: foreignSec })).status === 400, 'không chuyển được bài sang chương của khóa khác');
ok((await gv.post(`/admin/courses/${cid}/publish`)).status === 201, 'xuất bản khóa có bài đọc Markdown và tài liệu');
const u7 = await newLearner('Học liệu');
await u7.post(`/courses/${nc.body.slug}/enroll-free`);
const ml = (await u7.get(`/learn/${nc.body.slug}/lessons/${mdL.body.id}`)).body;
ok(ml.bodyHtml?.includes('<table>') && ml.bodyHtml.includes('<img src="/api/content-images/') && !ml.bodyHtml.includes('script') && ml.body === undefined,
  'người học thấy bài đọc đã định dạng, không nhận mã Markdown gốc', ml.bodyHtml);
ok(ml.resources?.length === 1 && ml.resources[0].title === 'Bài tập thực hành' && !JSON.stringify(ml).includes('storageKey') && !JSON.stringify(ml).includes('"resources/'),
  'người học thấy tài liệu đính kèm, không lộ đường dẫn kho file', ml.resources);
const dlPath = ml.resources[0].url.replace('/api', '');
const dl = await u7.get(dlPath, { raw: true });
ok(dl.status === 200 && /attachment/.test(dl.headers.get('content-disposition') ?? '') && dl.headers.get('content-type') === 'application/octet-stream' && (await dl.text()).startsWith('%PDF'),
  'tải tài liệu về dạng tải xuống');
ok((await other.get(dlPath)).status === 403, 'người chưa ghi danh không tải được tài liệu');
const early = await u7.post(`/learn/${nc.body.slug}/lessons/${mdL.body.id}/complete`);
ok(early.status === 400 && /ít nhất 2 giây/.test(early.body.message), 'bài đọc có thời gian tối thiểu: mở xong bấm ngay thì chưa hoàn thành được', early.body);
await sleep(2300);
ok((await u7.post(`/learn/${nc.body.slug}/lessons/${mdL.body.id}/complete`)).status === 201, 'đọc đủ thời gian thì hoàn thành được');
await gv.del(`/admin/resources/${res1.body.id}`);
ok((await u7.get(dlPath, { raw: true })).status === 200, 'xóa tài liệu khỏi bản nháp: phiên bản đang học vẫn tải được');

// Phụ đề
const secCourse = (await admin.get('/admin/courses')).body.find((c) => c.slug === SEC);
const vAsset = (await admin.get(`/admin/courses/${secCourse.id}`)).body.sections.flatMap((x) => x.lessons).find((l) => l.kind === 'VIDEO').media;
const srt = '1\n00:00:01,000 --> 00:00:04,000\nXin chào các bạn\n\n2\n00:00:05,000 --> 00:00:09,000\nHôm nay học về <b>an toàn</b> thông tin\n';
const cap1 = await admin.post(`/admin/media/${vAsset.id}/captions`, undefined, { form: form('phu-de.srt', srt, 'application/x-subrip', { lang: 'vi', label: 'Tiếng Việt' }) });
ok(cap1.status === 201 && cap1.body.captions.length === 1 && cap1.body.captions[0].cueCount === 2 && cap1.body.captions[0].isDefault, 'tải phụ đề SRT, đổi sang WebVTT, đặt làm mặc định', cap1.body);
ok((await admin.post(`/admin/media/${vAsset.id}/captions`, undefined, { form: form('x.vtt', 'không phải phụ đề', 'text/vtt', { lang: 'en', label: 'English' }) })).status === 400, 'file phụ đề không đọc được bị từ chối');
ok((await admin.post(`/admin/media/${vAsset.id}/captions`, undefined, { form: form('x.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n', 'text/vtt', { lang: 'tieng-viet', label: 'X' }) })).status === 400, 'mã ngôn ngữ sai bị từ chối');
ok((await admin.post(`/admin/media/${vAsset.id}/captions`, undefined, { form: form('x.vtt', 'WEBVTT\n\n01:00:01.000 --> 01:00:02.000\nHi\n', 'text/vtt', { lang: 'en', label: 'English' }) })).status === 400, 'phụ đề dài hơn video bị từ chối');
ok((await gv.post(`/admin/media/${vAsset.id}/captions`, undefined, { form: form('x.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n', 'text/vtt', { lang: 'en', label: 'English' }) })).status === 404, 'giảng viên không thêm phụ đề vào video của người khác');
const capLes = lessons.filter((l) => l.kind === 'VIDEO');
let withCap = null;
for (const l of capLes) { const b = (await u.get(`/learn/${SEC}/lessons/${l.id}`)).body; if (b.captions?.length) { withCap = { l, b }; break; } }
ok(withCap && withCap.b.captions[0].lang === 'vi' && withCap.b.captions[0].src.startsWith(`/api/learn/${SEC}/lessons/`), 'bài video có phụ đề, có ngay không cần xuất bản lại', withCap?.b.captions);
const vtt = await u.get(withCap.b.captions[0].src.replace('/api', ''), { raw: true });
const vttText = await vtt.text();
ok(vtt.status === 200 && vtt.headers.get('content-type')?.startsWith('text/vtt') && vttText.startsWith('WEBVTT') && vttText.includes('00:00:01.000 --> 00:00:04.000'), 'tải được phụ đề WebVTT');
const tr2 = (await u.get(`/learn/${SEC}/lessons/${withCap.l.id}/transcript`)).body;
ok(tr2.cues.length === 2 && tr2.cues[1].text === 'Hôm nay học về an toàn thông tin' && tr2.cues[0].start === 1, 'bản chép lời có mốc thời gian, bỏ thẻ định dạng', tr2);
ok((await anon.get(withCap.b.captions[0].src.replace('/api', ''))).status === 401, 'chưa đăng nhập thì không tải được phụ đề');
const capPreview = withCap.l.isPreview ? (await other.get(withCap.b.captions[0].src.replace('/api', ''), { raw: true })).status : 200;
ok(capPreview === 200, 'người học thử cũng xem được phụ đề của bài học thử');
const pubSec = await admin.post(`/admin/courses/${secCourse.id}/publish`);
ok(pubSec.status === 201 && Array.isArray(pubSec.body.warnings), 'xuất bản trả về danh sách nhắc nhở', pubSec.body);
ok(pubSec.body.warnings.every((w) => !w.includes(withCap.l.title)) && (capLes.length < 2 || pubSec.body.warnings.some((w) => /chưa có phụ đề/.test(w)) || capLes.every((l) => l.id === withCap.l.id)),
  'xuất bản nhắc video nào chưa có phụ đề', pubSec.body.warnings);
const capId = cap1.body.captions[0].id;
ok((await admin.del(`/admin/media/${vAsset.id}/captions/${capId}`)).status === 200 && !(await u.get(`/learn/${SEC}/lessons/${withCap.l.id}`)).body.captions.length, 'xóa phụ đề');

// Nhật ký học tập xAPI
const recs = (await u.get('/me/learning-records')).body;
const verbs = new Set(recs.map((r) => r.verb.id.split('/').pop()));
ok(['launched', 'completed', 'attempted', 'failed', 'passed'].every((v) => verbs.has(v)), 'nhật ký có mở bài, hoàn thành, bắt đầu làm, chưa đạt, đạt', [...verbs]);
ok(recs.every((r) => r.version === '1.0.3' && r.actor.account?.name && r.object.id.includes('/xapi/activities/')) && !JSON.stringify(recs).includes(u.email),
  'statement đúng khung xAPI 1.0.3, định danh bằng tài khoản, không lộ email');
const passedSt = recs.find((r) => r.verb.id.endsWith('/passed'));
ok(passedSt.result.score.scaled === 1 && passedSt.result.success === true && /^PT/.test(passedSt.result.duration), 'kết quả bài kiểm tra có điểm, đạt hay không, thời gian làm', passedSt.result);
ok(recs.some((r) => r.verb.id.endsWith('/completed') && r.object.definition.type.endsWith('/course')), 'có sự kiện hoàn thành khóa học');
const vidDone = recs.find((r) => r.verb.id.endsWith('/completed') && r.object.definition.type.endsWith('/lesson') && r.result?.extensions);
ok(vidDone && Object.values(vidDone.result.extensions)[0] >= 90, 'hoàn thành bài video ghi kèm phần trăm đã xem', vidDone?.result);
const courseRecs = await admin.get(`/admin/courses/${secCourse.id}/learning-records`);
ok(courseRecs.status === 200 && courseRecs.body.some((r) => r.actor.name === 'Người học mới'), 'quản trị xem nhật ký học tập của khóa');
ok((await gv2.get(`/admin/courses/${secCourse.id}/learning-records`)).status === 403, 'giảng viên không phụ trách không xem được nhật ký khóa');
const exp2 = JSON.parse(await (await u.get('/me/export', { raw: true })).text());
ok(exp2.learningRecords.length === recs.length && exp2.progress.every((p) => !('watchedMap' in p)), 'xuất dữ liệu cá nhân có nhật ký học tập');

console.log('20. Đánh giá: ngân hàng câu hỏi, 7 loại câu, chấm tay, phúc khảo, bài tập, sổ điểm, điều kiện mở bài');
const ec = await gv.post('/admin/courses', { title: 'Kiểm thử đánh giá' });
const ecId = ec.body.id;
await gv.patch(`/admin/courses/${ecId}`, { accessMode: 'FREE', summary: 'Khóa kiểm thử', minGradePercent: 60 });
const ecSec1 = (await gv.get(`/admin/courses/${ecId}`)).body.sections[0].id;
// Ngân hàng
const bq = (i, tag, diff) => ({ kind: 'SINGLE', text: `Câu ngân hàng ${i}`, options: [{ id: 'a', text: 'Đúng' }, { id: 'b', text: 'Sai' }], correct: ['a'], tags: [tag], difficulty: diff, points: 1 });
for (let i = 1; i <= 3; i++) await gv.post(`/admin/courses/${ecId}/bank`, bq(i, 'co-ban', 1));
for (let i = 4; i <= 6; i++) await gv.post(`/admin/courses/${ecId}/bank`, bq(i, 'nang-cao', 3));
ok((await gv.post(`/admin/courses/${ecId}/bank`, { kind: 'SINGLE', text: 'x', options: [{ id: 'a', text: '1' }], correct: ['a'] })).status === 400, 'câu thiếu lựa chọn bị từ chối');
let bank = (await gv.get(`/admin/courses/${ecId}/bank`)).body;
ok(bank.questions.length === 6 && bank.tags.join() === 'co-ban,nang-cao', 'ngân hàng có 6 câu, 2 nhãn', bank.tags);
const tplRes = await gv.get('/admin/bank-template.xlsx', { raw: true });
const tpl = Buffer.from(await tplRes.arrayBuffer());
const impX = await gv.post(`/admin/courses/${ecId}/bank/import`, undefined, { form: form('mau.xlsx', tpl, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { tag: 'nhap-excel' }) });
ok(impX.status === 201 && impX.body.created === 2 && !impX.body.skipped.length, 'nhập câu hỏi từ tệp Excel mẫu', impX.body);
const qtiRes = await gv.get(`/admin/courses/${ecId}/bank/export?format=qti`, { raw: true });
const qtiZip = Buffer.from(await qtiRes.arrayBuffer());
ok(qtiRes.status === 200 && qtiZip.subarray(0, 2).toString() === 'PK', 'xuất ngân hàng thành gói QTI 3.0 (.zip)');
const ec2 = await gv.post('/admin/courses', { title: 'Khóa nhận câu hỏi QTI' });
const impQ = await gv.post(`/admin/courses/${ec2.body.id}/bank/import`, undefined, { form: form('qti3.zip', qtiZip, 'application/zip') });
ok(impQ.status === 201 && impQ.body.created === 8, 'nhập gói QTI vào khóa khác đủ 8 câu', impQ.body);
ok((await gv2.get(`/admin/courses/${ecId}/bank`)).status === 403, 'giảng viên khác không xem được ngân hàng câu hỏi');
// Bài kiểm tra có đủ loại câu + rút từ ngân hàng
const qz = await gv.post(`/admin/sections/${ecSec1}/lessons`, { title: 'Kiểm tra tổng hợp', kind: 'QUIZ' });
const fixed = [
  { kind: 'TRUE_FALSE', text: 'Git là hệ quản lý phiên bản', correct: ['true'], points: 1 },
  { kind: 'FILL_BLANK', text: 'git ___ tạo kho mới', correct: ['init'], points: 1 },
  { kind: 'MATCHING', text: 'Ghép lệnh với việc', options: [{ id: 'p', text: 'tạo kho' }, { id: 'q', text: 'gửi lên' }], data: { lefts: [{ id: 'p', text: 'init' }, { id: 'q', text: 'push' }] }, points: 2 },
  { kind: 'ORDERING', text: 'Sắp xếp các bước', options: [{ id: 'a', text: 'add' }, { id: 'b', text: 'commit' }, { id: 'c', text: 'push' }], points: 1 },
  { kind: 'SHORT_ANSWER', text: 'Branch dùng để làm gì?', data: { sampleAnswer: 'Làm việc song song' }, points: 3 },
];
const qzBody = (rules) => ({ passPercent: 60, timeLimitSec: 600, maxAttempts: 3, shuffleQuestions: true, shuffleOptions: true, partialCredit: true, drawRules: rules, questions: fixed });
ok((await gv.put(`/admin/lessons/${qz.body.id}/quiz`, qzBody([{ tag: 'nang-cao', count: 10 }]))).status === 200, 'lưu bài kiểm tra 5 loại câu và quy tắc rút đề');
const pubBad = await gv.post(`/admin/courses/${ecId}/publish`);
ok(pubBad.status === 400 && /ngân hàng chỉ có 3/.test(pubBad.body.message), 'xuất bản báo khi ngân hàng không đủ câu để rút', pubBad.body);
await gv.put(`/admin/lessons/${qz.body.id}/quiz`, qzBody([{ tag: 'co-ban', count: 2 }]));
const qzDraft1 = (await gv.get(`/admin/courses/${ecId}`)).body.sections[0].lessons.find((l) => l.id === qz.body.id).quiz.questions;
await gv.put(`/admin/lessons/${qz.body.id}/quiz`, { ...qzBody([{ tag: 'co-ban', count: 2 }]), questions: qzDraft1.map((q) => ({ ...q, text: q.text + ' ' })) });
const qzDraft2 = (await gv.get(`/admin/courses/${ecId}`)).body.sections[0].lessons.find((l) => l.id === qz.body.id).quiz.questions;
ok(qzDraft2.map((q) => q.id).join() === qzDraft1.map((q) => q.id).join(), 'sửa bài kiểm tra giữ nguyên mã câu hỏi');
// Bài tập, điều kiện mở bài
const asg = await gv.post(`/admin/sections/${ecSec1}/lessons`, { title: 'Bài tập Git', kind: 'ASSIGNMENT' });
await gv.patch(`/admin/lessons/${asg.body.id}`, { body: 'Nộp ảnh chụp lệnh git log của bạn.', gradeWeight: 2 });
const rubric = [{ id: 'r1', title: 'Đúng lệnh', maxPoints: 6 }, { id: 'r2', title: 'Trình bày', maxPoints: 4 }];
ok((await gv.put(`/admin/lessons/${asg.body.id}/assignment`, { maxFiles: 2, maxSizeMb: 5, allowedExt: ['exe'], allowText: true, rubric, passPercent: 50, maxSubmissions: 2 })).status === 400, 'không cho nhận tệp chạy được (.exe)');
ok((await gv.put(`/admin/lessons/${asg.body.id}/assignment`, { maxFiles: 2, maxSizeMb: 5, allowedExt: ['pdf', 'png'], allowText: true, rubric, passPercent: 50, maxSubmissions: 2 })).status === 200, 'lưu cấu hình bài tập và 2 tiêu chí chấm');
const intro = await gv.post(`/admin/sections/${ecSec1}/lessons`, { title: 'Đọc trước', kind: 'TEXT' });
await gv.post(`/admin/lessons/${intro.body.id}/move`, { dir: 'up' }); await gv.post(`/admin/lessons/${intro.body.id}/move`, { dir: 'up' });
await gv.patch(`/admin/lessons/${asg.body.id}`, { prerequisiteIds: [intro.body.id] });
ok((await gv.patch(`/admin/lessons/${asg.body.id}`, { prerequisiteIds: [asg.body.id] })).status === 400, 'bài không thể tự làm tiên quyết của chính nó');
const ecSec2 = await gv.post(`/admin/courses/${ecId}/sections`, { title: 'Chương mở sau' });
const later = await gv.post(`/admin/sections/${ecSec2.body.id}/lessons`, { title: 'Bài mở sau', kind: 'TEXT' });
const future = new Date(Date.now() + 3 * 86400_000).toISOString();
ok((await gv.patch(`/admin/sections/${ecSec2.body.id}`, { unlockAt: future })).status === 200, 'đặt ngày mở chương 2');
const pubE = await gv.post(`/admin/courses/${ecId}/publish`);
ok(pubE.status === 201, 'xuất bản khóa có bài kiểm tra, bài tập, điều kiện mở bài', pubE.body);
const slugE = (await gv.get('/admin/courses')).body.find((c) => c.id === ecId).slug;
const work = (name, data) => { const f = new FormData(); f.append('files', new Blob([data]), name); return f; };
const u8 = await newLearner('Học viên đánh giá');
await u8.post(`/courses/${slugE}/enroll-free`);
const out8 = (await u8.get(`/learn/${slugE}`)).body;
const flat8 = out8.sections.flatMap((x) => x.lessons);
const lockAsg = flat8.find((l) => l.id === asg.body.id), lockLater = flat8.find((l) => l.id === later.body.id);
ok(lockAsg.locked && /Đọc trước/.test(lockAsg.lockReason) && lockLater.locked && /mở lúc/.test(lockLater.lockReason) && lockLater.unlockAt === future,
  'mục lục báo bài chưa mở: cần bài tiên quyết, chương mở theo ngày', { lockAsg, lockLater });
const lockedView = (await u8.get(`/learn/${slugE}/lessons/${later.body.id}`)).body;
ok(lockedView.locked === true && lockedView.bodyHtml === undefined, 'mở bài chưa tới ngày: chỉ thấy lý do, không thấy nội dung');
ok((await u8.post(`/learn/${slugE}/lessons/${later.body.id}/complete`)).status === 403, 'không đánh dấu hoàn thành được bài chưa mở');
ok((await u8.post(`/learn/${slugE}/lessons/${asg.body.id}/submissions`, undefined, { form: work('a.pdf', '%PDF-1.4') })).status === 403, 'không nộp được bài tập khi chưa xong bài tiên quyết');
await u8.get(`/learn/${slugE}/lessons/${intro.body.id}`);
await u8.post(`/learn/${slugE}/lessons/${intro.body.id}/complete`);
ok(!(await u8.get(`/learn/${slugE}`)).body.sections.flatMap((x) => x.lessons).find((l) => l.id === asg.body.id).locked, 'xong bài tiên quyết thì bài tập mở');
// Làm bài kiểm tra
const at8 = await u8.post(`/learn/${slugE}/lessons/${qz.body.id}/attempts`);
const items8 = at8.body.questions;
ok(at8.status === 201 && items8.length === 7 && !JSON.stringify(items8).includes('"correct"') && !JSON.stringify(items8).includes('sampleAnswer'), 'đề có 5 câu cố định và 2 câu rút từ ngân hàng, không lộ đáp án', items8.length);
const m8 = items8.find((q) => q.kind === 'MATCHING');
ok(m8.lefts.length === 2 && m8.options.length === 2, 'câu ghép đôi có vế trái và vế phải');
ok(items8.filter((q) => q.kind === 'SINGLE').every((q) => bank.questions.some((b) => b.id === q.id && b.tags.includes('co-ban'))), 'câu rút đúng nhãn co-ban');
const ans8 = {};
for (const q of items8) {
  if (q.kind === 'SINGLE') ans8[q.id] = ['a'];
  if (q.kind === 'TRUE_FALSE') ans8[q.id] = ['true'];
  if (q.kind === 'FILL_BLANK') ans8[q.id] = ['  INIT '];
  if (q.kind === 'MATCHING') ans8[q.id] = ['p:p', 'q:p'];
  if (q.kind === 'ORDERING') ans8[q.id] = ['a', 'b', 'c'].map((t) => q.options.find((o) => o.text === ['add', 'commit', 'push'][['a', 'b', 'c'].indexOf(t)]).id);
  if (q.kind === 'SHORT_ANSWER') ans8[q.id] = ['Để phát triển tính năng mà không ảnh hưởng nhánh chính'];
}
const sub8 = await u8.post(`/learn/attempts/${at8.body.id}/submit`, { answers: ans8 });
const saQ = sub8.body.questions.find((q) => q.kind === 'SHORT_ANSWER');
const mQ = sub8.body.questions.find((q) => q.kind === 'MATCHING');
ok(sub8.body.needsReview === true && sub8.body.scorePercent === null && sub8.body.itemScores[saQ.id].pending && sub8.body.itemScores[mQ.id].earned === 1,
  'có câu tự luận: chờ chấm tay; câu ghép đôi được điểm từng phần', sub8.body.itemScores);
ok(!(await u8.get(`/learn/${slugE}`)).body.sections.flatMap((x) => x.lessons).find((l) => l.id === qz.body.id).done, 'chưa chấm xong thì bài kiểm tra chưa tính hoàn thành');
const rv = (await gv.get('/admin/reviews')).body;
ok(rv.attempts.some((a) => a.id === at8.body.id && a.learner.fullName === 'Học viên đánh giá'), 'hàng chờ chấm có lượt làm cần chấm tay');
ok((await gv2.post(`/admin/attempts/${at8.body.id}/grade`, { scores: { [saQ.id]: 3 } })).status === 403, 'giảng viên không phụ trách không chấm được');
ok((await gv.post(`/admin/attempts/${at8.body.id}/grade`, { scores: {} })).status === 400, 'chưa cho điểm câu tự luận thì không chấm xong được');
const gr8 = await gv.post(`/admin/attempts/${at8.body.id}/grade`, { scores: { [saQ.id]: 2 }, feedback: 'Ý đúng, cần ví dụ' });
// 1+1+1(ghép đôi 1/2)+1(sắp xếp)+2(tự luận)+2 câu ngân hàng = 8/10
ok(gr8.status === 201 && gr8.body.scorePercent === 80 && gr8.body.passed === true, 'chấm tay: điểm 80%, đạt', gr8.body);
ok((await gv.post(`/admin/attempts/${at8.body.id}/grade`, { scores: { [saQ.id]: 3 } })).status === 409, 'không chấm lại lượt đã chấm (phải qua phúc khảo)');
const v8 = (await u8.get(`/learn/attempts/${at8.body.id}`)).body;
ok(v8.feedback === 'Ý đúng, cần ví dụ' && v8.passed && v8.questions.find((q) => q.kind === 'SHORT_ANSWER').sampleAnswer === 'Làm việc song song', 'người học thấy điểm, nhận xét và bài mẫu');
// Phúc khảo
ok((await u8.post(`/learn/attempts/${at8.body.id}/appeal`, { reason: 'ngắn' })).status === 400, 'lý do phúc khảo quá ngắn bị từ chối');
const ap8 = await u8.post(`/learn/attempts/${at8.body.id}/appeal`, { reason: 'Câu tự luận em đã nêu đủ ý chính, xin thầy xem lại.' });
ok(ap8.status === 201, 'người học xin phúc khảo');
ok((await u8.post(`/learn/attempts/${at8.body.id}/appeal`, { reason: 'Xin xem lại lần nữa giúp em.' })).status === 409, 'mỗi bài chỉ một yêu cầu phúc khảo');
ok((await gv.get('/admin/reviews')).body.appeals.some((a) => a.id === ap8.body.id), 'yêu cầu phúc khảo vào hàng chờ của giảng viên');
const res8 = await gv.post(`/admin/appeals/${ap8.body.id}/resolve`, { decision: 'ACCEPTED', response: 'Đồng ý, cộng thêm 1 điểm', scores: { [saQ.id]: 3 } });
ok(res8.status === 201 && res8.body.oldScore === 80 && res8.body.newScore === 90, 'chấp nhận phúc khảo: điểm từ 80% lên 90%', res8.body);
ok((await u8.get(`/learn/attempts/${at8.body.id}`)).body.appeal.status === 'ACCEPTED', 'người học thấy kết quả phúc khảo');
// Bài tập
ok((await u8.post(`/learn/${slugE}/lessons/${asg.body.id}/submissions`, undefined, { form: work('virus.exe', 'MZ') })).status === 400, 'tệp sai định dạng bị từ chối');
const fd8 = new FormData(); fd8.append('files', new Blob(['%PDF-1.4 git log']), 'Ảnh git log.pdf'); fd8.append('text', 'Em gửi kết quả git log.');
const s8 = await u8.post(`/learn/${slugE}/lessons/${asg.body.id}/submissions`, undefined, { form: fd8 });
ok(s8.status === 201 && s8.body.files[0].filename === 'Ảnh git log.pdf' && s8.body.status === 'SUBMITTED', 'nộp bài tập có tệp và bài viết', s8.body);
ok((await u8.post(`/learn/${slugE}/lessons/${asg.body.id}/submissions`, undefined, { form: work('b.pdf', '%PDF') })).status === 409, 'đang chờ chấm thì chưa nộp lại được');
ok((await u8.get(s8.body.files[0].url.replace('/api', ''), { raw: true })).status === 200 && (await other.get(s8.body.files[0].url.replace('/api', ''))).status === 404, 'người nộp tải lại được tệp, người khác không');
const gs = (await gv.get(`/admin/submissions/${s8.body.id}`)).body;
ok(gs.rubric.length === 2 && gs.files.length === 1 && (await gv.get(gs.files[0].url.replace('/api', ''), { raw: true })).status === 200, 'giảng viên xem bài nộp, tải tệp, thấy tiêu chí');
ok((await gv.post(`/admin/submissions/${s8.body.id}/grade`, { rubricScores: { r1: 9, r2: 4 } })).status === 400, 'điểm vượt mức tối đa của tiêu chí bị từ chối');
const g8 = await gv.post(`/admin/submissions/${s8.body.id}/grade`, { rubricScores: { r1: 5, r2: 2 }, feedback: 'Thiếu chú thích' });
ok(g8.status === 201 && g8.body.scorePercent === 70 && g8.body.passed, 'chấm bài tập theo tiêu chí: 70%, đạt', g8.body);
ok((await u8.get(`/learn/${slugE}/lessons/${asg.body.id}`)).body.assignment.submissions[0].feedback === 'Thiếu chú thích', 'người học thấy điểm và nhận xét bài tập');
// Điểm, sổ điểm, chứng chỉ theo điểm tổng
const gr = (await u8.get(`/learn/${slugE}/grades`)).body;
// (90*1 + 70*2)/3 = 77
ok(gr.percent === 77 && gr.minGradePercent === 60 && gr.items.length === 2, 'điểm tổng có trọng số: (90 + 70 x 2) / 3 = 77%', gr);
const gb = (await gv.get(`/admin/courses/${ecId}/gradebook`)).body;
ok(gb.rows.some((r) => r.fullName === 'Học viên đánh giá' && r.grade === 77 && r.scores[asg.body.id] === 70), 'sổ điểm của khóa có học viên và điểm từng bài');
const gbx = await gv.get(`/admin/courses/${ecId}/gradebook.xlsx`, { raw: true });
ok(gbx.status === 200 && /so-diem/.test(gbx.headers.get('content-disposition') ?? ''), 'tải sổ điểm Excel');
const st = (await gv.get(`/admin/courses/${ecId}/question-stats`)).body;
ok(st.length === 7 && st.some((x) => x.correctRate === 0), 'thống kê từng câu: tỉ lệ đúng', st.map((x) => x.correctRate));
const ev8 = (await u8.get('/me/learning-records')).body.map((r) => r.verb.id.split('/').pop());
ok(ev8.filter((v) => v === 'passed').length >= 3, 'nhật ký ghi kết quả chấm tay, phúc khảo và bài tập', ev8);
// Học tuần tự
await gv.patch(`/admin/sections/${ecSec2.body.id}`, { unlockAt: null });
await gv.patch(`/admin/courses/${ecId}`, { sequential: true });
await gv.post(`/admin/courses/${ecId}/publish`);
const u9 = await newLearner('Học tuần tự');
await u9.post(`/courses/${slugE}/enroll-free`);
const f9 = (await u9.get(`/learn/${slugE}`)).body.sections.flatMap((x) => x.lessons);
ok(!f9[0].locked && f9.slice(1).every((l) => l.locked && /bài trước/.test(l.lockReason)), 'học tuần tự: chỉ bài đầu mở', f9.map((l) => l.locked));
ok((await u9.post(`/learn/${slugE}/lessons/${qz.body.id}/attempts`)).status === 403, 'học tuần tự: chưa làm được bài kiểm tra khi chưa xong bài trước');
await u9.get(`/learn/${slugE}/lessons/${f9[0].id}`); await u9.post(`/learn/${slugE}/lessons/${f9[0].id}/complete`);
ok(!(await u9.get(`/learn/${slugE}`)).body.sections.flatMap((x) => x.lessons)[1].locked, 'xong bài đầu thì bài thứ hai mở');

console.log('21. Gói SCORM 1.2 và 2004: tải lên, mở bài, lưu dữ liệu, hoàn thành, điểm');
const zipOf = async (files) => { const z = new JSZip(); for (const [k, v] of Object.entries(files)) z.file(k, v); return Buffer.from(await z.generateAsync({ type: 'uint8array' })); };
const man12 = `<?xml version="1.0"?><manifest identifier="m1" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2"><metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
<organizations default="o1"><organization identifier="o1"><title>An toàn mật khẩu</title><item identifier="i1" identifierref="r1"><title>Bài 1</title></item></organization></organizations>
<resources><resource identifier="r1" type="webcontent" adlcp:scormtype="sco" href="index.html"><file href="index.html"/></resource></resources></manifest>`;
const man04 = `<?xml version="1.0"?><manifest identifier="m2" xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_v1p3"><metadata><schema>ADL SCORM</schema><schemaversion>2004 4th Edition</schemaversion></metadata>
<organizations default="o1"><organization identifier="o1"><title>Nhận diện lừa đảo</title><item identifier="i1" identifierref="r1" parameters="?lang=vi"><title>Bài</title></item></organization></organizations>
<resources xml:base="noi-dung/"><resource identifier="r1" type="webcontent" adlcp:scormType="sco" href="bat-dau.html"/></resources></manifest>`;
const sco = '<!doctype html><html><head><link rel="stylesheet" href="kieu.css"></head><body><h1>Nội dung SCORM</h1></body></html>';
const sc = await gv.post('/admin/courses', { title: 'Khóa SCORM kiểm thử' });
await gv.patch(`/admin/courses/${sc.body.id}`, { accessMode: 'FREE', summary: 'Gói nội dung chuẩn' });
const scSec = (await gv.get(`/admin/courses/${sc.body.id}`)).body.sections[0].id;
const p12 = await gv.post(`/admin/sections/${scSec}/lessons`, { title: 'Bài SCORM 1.2', kind: 'PACKAGE' });
const upPkg = (lessonId, name, buf) => gv.post(`/admin/lessons/${lessonId}/package`, undefined, { form: form(name, buf, 'application/zip') });
ok((await upPkg(p12.body.id, 'x.zip', 'khong phai zip')).status === 400, 'tệp không phải zip bị từ chối');
ok(/không an toàn/.test((await upPkg(p12.body.id, 'slip.zip', await zipOf({ 'imsmanifest.xml': man12, 'index.html': sco, '../../thoat.txt': 'x' }))).body.message), 'gói có đường dẫn ../ (zip-slip) bị từ chối');
ok(/imsmanifest/.test((await upPkg(p12.body.id, 'rong.zip', await zipOf({ 'index.html': sco }))).body.message), 'gói thiếu manifest bị từ chối');
ok(/trang mở đầu/.test((await upPkg(p12.body.id, 'thieu.zip', await zipOf({ 'imsmanifest.xml': man12 }))).body.message), 'manifest trỏ tới trang không có trong gói bị từ chối');
ok((await gv2.post(`/admin/lessons/${p12.body.id}/package`, undefined, { form: form('a.zip', await zipOf({ 'imsmanifest.xml': man12, 'index.html': sco }), 'application/zip') })).status === 403, 'giảng viên khác không tải gói vào khóa này được');
const u12 = await upPkg(p12.body.id, 'Gói mật khẩu.zip', await zipOf({ 'imsmanifest.xml': man12, 'index.html': sco, 'kieu.css': 'h1{color:red}' }));
ok(u12.status === 201 && u12.body.standard === 'SCORM12' && u12.body.launch === 'index.html' && u12.body.title === 'An toàn mật khẩu' && u12.body.filename === 'Gói mật khẩu.zip', 'tải gói SCORM 1.2: nhận đúng chuẩn, tên, trang mở đầu', u12.body);
await gv.patch(`/admin/lessons/${p12.body.id}`, { packageGraded: true, packagePassPercent: 70, gradeWeight: 1 });
const p04 = await gv.post(`/admin/sections/${scSec}/lessons`, { title: 'Bài SCORM 2004', kind: 'PACKAGE' });
const u04 = await upPkg(p04.body.id, 'g.zip', await zipOf({ 'goi/imsmanifest.xml': man04, 'goi/noi-dung/bat-dau.html': sco }));
ok(u04.status === 201 && u04.body.standard === 'SCORM2004' && u04.body.launch === 'noi-dung/bat-dau.html?lang=vi', 'gói SCORM 2004 trong thư mục bọc: tính cả xml:base và tham số', u04.body);
await gv.patch(`/admin/lessons/${p04.body.id}`, { packageGraded: true, packagePassPercent: 70 });
const prevPk = (await gv.get(`/admin/lessons/${p12.body.id}/package`)).body;
ok(prevPk.package.fileCount === 3 && prevPk.previewUrl?.includes('/pkg/'), 'giảng viên có đường xem thử gói');
const prevPath = new URL(prevPk.previewUrl).pathname;
ok((await anon.post(`${prevPath}commit`, { values: { 'cmi.core.lesson_status': 'passed' } }, { csrf: false })).body.review === true, 'xem thử không ghi dữ liệu');
ok((await gv.post(`/admin/courses/${sc.body.id}/publish`)).status === 201, 'xuất bản khóa có 2 bài gói nội dung');
const slugSc = (await gv.get('/admin/courses')).body.find((x) => x.id === sc.body.id).slug;
const u10 = await newLearner('Học viên SCORM');
await u10.post(`/courses/${slugSc}/enroll-free`);
const l12 = (await u10.get(`/learn/${slugSc}/lessons/${p12.body.id}`)).body;
ok(l12.package?.standard === 'SCORM12' && l12.package.launchUrl.startsWith('http://localhost:4000/pkg/') && l12.package.status === null, 'bài gói trả đường mở ở miền nội dung riêng', l12.package);
const base = new URL(l12.package.launchUrl).pathname;
const wr = await anon.get(base, { raw: true });
const wrHtml = await wr.text();
ok(wr.status === 200 && !wr.headers.get('x-frame-options') && /frame-ancestors 'self' http:\/\/localhost:3000/.test(wr.headers.get('content-security-policy')) && wr.headers.get('referrer-policy') === 'no-referrer' && wrHtml.includes('window.API='), 'trang bọc: có API SCORM 1.2, chỉ trang học được nhúng, không gửi Referer', [wr.headers.get('content-security-policy')]);
ok(!wr.headers.get('set-cookie') && wrHtml.includes('var V="SCORM12"'), 'miền nội dung không đặt cookie; trang bọc chạy chế độ SCORM 1.2');
const in1 = (await anon.get(`${base}init`)).body;
ok(in1.values['cmi.core.student_name'] === 'Học viên SCORM' && in1.values['cmi.core.lesson_status'] === 'not attempted' && in1.values['cmi.core.entry'] === 'ab-initio' && in1.values['cmi.student_data.mastery_score'] === '70' && in1.launch === 'index.html', 'dữ liệu ban đầu: tên người học, chưa học, lần đầu, điểm đạt 70', in1.values);
const fIdx = await anon.get(`${base}c/index.html`, { raw: true });
ok(fIdx.status === 200 && /text\/html/.test(fIdx.headers.get('content-type')) && (await anon.get(`${base}c/kieu.css`, { raw: true })).headers.get('content-type').startsWith('text/css'), 'phục vụ tệp trong gói đúng loại');
ok((await anon.get(`${base}c/..%2F..%2F${u04.body.id}%2Fnoi-dung%2Fbat-dau.html`)).status === 404 && (await anon.get(`${base}c/khong-co.html`)).status === 404, 'không đọc được tệp ngoài gói hay tệp không có');
const bad = base.replace(/\.[^.\/]+\/$/, '.sai/');
ok((await anon.get(`${bad}init`)).status === 403, 'vé bị sửa thì bị từ chối');
let cm = await anon.post(`${base}commit`, { values: { 'cmi.core.lesson_status': 'incomplete', 'cmi.core.lesson_location': 'trang-3', 'cmi.suspend_data': 'a=1', 'cmi.core.exit': 'suspend', 'cmi.core.student_name': 'Kẻ gian', 'cmi.core.score.raw': 'abc', 'cmi.core.session_time': '00:00:40.00' }, finish: true, elapsedSec: 45 }, { csrf: false });
ok(cm.status === 201 && cm.body.completion === 'incomplete' && cm.body.done === false, 'lưu dữ liệu: đang học dở', cm.body);
const in2 = (await anon.get(`${base}init`)).body.values;
ok(in2['cmi.core.entry'] === 'resume' && in2['cmi.core.lesson_location'] === 'trang-3' && in2['cmi.suspend_data'] === 'a=1' && in2['cmi.core.student_name'] === 'Học viên SCORM' && in2['cmi.core.total_time'] === '0000:00:40' && in2['cmi.core.score.raw'] === undefined,
  'lần sau học tiếp: vị trí, dữ liệu tạm, tổng thời gian; không ghi được phần chỉ đọc hay điểm sai kiểu', in2);
ok((await u10.post(`/learn/${slugSc}/lessons/${p12.body.id}/complete`)).status === 400, 'không tự bấm hoàn thành bài gói được');
cm = await anon.post(`${base}commit`, { values: { 'cmi.core.lesson_status': 'passed', 'cmi.core.score.raw': '85', 'cmi.core.score.max': '100' }, finish: true, elapsedSec: 20 }, { csrf: false });
ok(cm.body.done === true && cm.body.success === 'passed' && cm.body.scorePercent === 85, 'nội dung báo đạt 85 điểm: bài hoàn thành', cm.body);
ok((await u10.get(`/learn/${slugSc}`)).body.sections[0].lessons.find((x) => x.id === p12.body.id).done, 'mục lục ghi bài gói đã xong');
// SCORM 2004: chỉ báo điểm, máy chủ so với điểm đạt
const b04 = new URL((await u10.get(`/learn/${slugSc}/lessons/${p04.body.id}`)).body.package.launchUrl).pathname;
const w04 = await (await anon.get(b04, { raw: true })).text();
ok(w04.includes('window.API_1484_11=') && (await anon.get(`${b04}init`)).body.values['cmi.scaled_passing_score'] === '0.7', 'gói 2004: API_1484_11, điểm đạt 0.7');
cm = await anon.post(`${b04}commit`, { values: { 'cmi.completion_status': 'completed', 'cmi.score.scaled': '0.6' }, finish: true, elapsedSec: 30 }, { csrf: false });
ok(cm.body.done === false && cm.body.success === 'failed' && cm.body.scorePercent === 60, 'gói 2004 xong nhưng 60% dưới mức 70%: chưa đạt', cm.body);
cm = await anon.post(`${b04}commit`, { values: { 'cmi.completion_status': 'completed', 'cmi.score.scaled': '0.9', 'cmi.session_time': 'PT1M5S' }, finish: true, elapsedSec: 70 }, { csrf: false });
ok(cm.body.done === true && cm.body.scorePercent === 90 && cm.body.completedCourse === true, 'làm lại 90%: đạt, xong khóa', cm.body);
const g10 = (await u10.get(`/learn/${slugSc}/grades`)).body;
ok(g10.items.length === 2 && g10.percent === 88, 'điểm tổng tính cả bài gói: (85 + 90) / 2', g10);
const ev10 = (await u10.get('/me/learning-records')).body.map((r) => r.verb.id.split('/').pop());
ok(ev10.includes('attempted') && ev10.filter((v) => v === 'passed').length === 2 && ev10.includes('failed'), 'nhật ký xAPI ghi bắt đầu, đạt, chưa đạt của bài gói', ev10);
ok((await anon.post(`${b04}commit`, { values: {} }, { csrf: false })).status === 201 && (await u10.get('/me/certificates')).status !== 500, 'lưu lại sau khi xong không lỗi');

console.log('22. cmi5 và kho xAPI (LRS): mở CAU, fetch, State API, luật cmi5, khóa công cụ ngoài, chuyển sang LRS ngoài');
// LRS ngoài giả lập để nhận statement chuyển tiếp
const forwarded = [];
const fwdServer = createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { forwarded.push({ auth: req.headers.authorization, ver: req.headers['x-experience-api-version'], body: JSON.parse(b) }); } catch {} res.writeHead(200, { 'content-type': 'application/json' }); res.end('[]'); }); });
await new Promise((r) => fwdServer.listen(4950, '127.0.0.1', r));
const CAU = 'https://hocvien.example/cmi5/au/phishing-1';
const cmi5Xml = (url, extra = '') => `<?xml version="1.0"?><courseStructure xmlns="https://w3id.org/xapi/profiles/cmi5/v1/CourseStructure.xsd"><course id="https://hocvien.example/cmi5/course"><title><langstring lang="vi">Lừa đảo qua email</langstring></title><description><langstring lang="vi">x</langstring></description></course>
<au id="${CAU}" moveOn="CompletedAndPassed" masteryScore="0.8" ${extra}><title><langstring lang="vi">Nhận diện email lừa đảo</langstring></title><description><langstring lang="vi">x</langstring></description><url>${url}</url></au></courseStructure>`;
const cxc = await gv.post('/admin/courses', { title: 'Khóa cmi5 kiểm thử' });
await gv.patch(`/admin/courses/${cxc.body.id}`, { accessMode: 'FREE', summary: 'cmi5' });
const xSec = (await gv.get(`/admin/courses/${cxc.body.id}`)).body.sections[0].id;
const cxl = await gv.post(`/admin/sections/${xSec}/lessons`, { title: 'Bài cmi5', kind: 'PACKAGE' });
ok(/bên ngoài/.test((await upPkg(cxl.body.id, 'ngoai.zip', await zipOf({ 'cmi5.xml': cmi5Xml('https://ngoai.example/au.html') }))).body.message), 'AU trỏ ra địa chỉ ngoài gói bị từ chối');
const cux = await upPkg(cxl.body.id, 'cmi5.zip', await zipOf({ 'cmi5.xml': cmi5Xml('au/index.html?che-do=hoc'), 'au/index.html': '<!doctype html><title>CAU</title><p>CAU</p>' }));
ok(cux.status === 201 && cux.body.standard === 'CMI5' && cux.body.auId === CAU && cux.body.moveOn === 'CompletedAndPassed' && cux.body.masteryScore === 0.8 && cux.body.title === 'Nhận diện email lừa đảo', 'tải gói cmi5: đọc CAU, moveOn, masteryScore', cux.body);
await gv.patch(`/admin/lessons/${cxl.body.id}`, { packageGraded: true, packagePassPercent: 80 });
await gv.post(`/admin/courses/${cxc.body.id}/publish`);
const slugX = (await gv.get('/admin/courses')).body.find((x) => x.id === cxc.body.id).slug;
const u11 = await newLearner('Học viên cmi5');
await u11.post(`/courses/${slugX}/enroll-free`);
const clx = (await u11.get(`/learn/${slugX}/lessons/${cxl.body.id}`)).body;
ok(clx.package.standard === 'CMI5' && clx.package.launchUrl.endsWith('/cmi5'), 'bài cmi5 có đường mở CAU');
const clr = await anon.get(new URL(clx.package.launchUrl).pathname, { raw: true });
const cloc = new URL(clr.headers.get('location'), 'http://localhost:4000');
const clq = Object.fromEntries(cloc.searchParams);
ok(clr.status === 302 && cloc.pathname.endsWith('/c/au/index.html') && clq['che-do'] === 'hoc' && clq.endpoint === 'http://localhost:4000/xapi/' && clq.activityId === CAU && /^[0-9a-f-]{36}$/.test(clq.registration) && JSON.parse(clq.actor).account.name && /\/xapi\/cmi5\/fetch\//.test(clq.fetch),
  'mở CAU: chuyển tới CAU kèm endpoint, fetch, actor, registration, activityId (cmi5 mục 8.1)', clq);
const cfpath = new URL(clq.fetch).pathname;
const cf1 = await anon.post(cfpath, undefined, { csrf: false });
const cf2 = await anon.post(cfpath, undefined, { csrf: false });
ok(cf1.status === 200 && cf1.body['auth-token'] && cf2.body['error-code'] === '1', 'fetch trả auth-token một lần; lần hai báo lỗi', [cf1.body, cf2.body]);
const tok11 = cf1.body['auth-token'];
const actor11 = JSON.parse(clq.actor), reg11 = clq.registration;
const cxr = async (method, path, { auth = `Basic ${tok11}`, body, ver = true, type = 'application/json' } = {}) => {
  const h = { ...(auth ? { authorization: auth } : {}), ...(ver ? { 'x-experience-api-version': '1.0.3' } : {}), ...(body !== undefined ? { 'content-type': type } : {}) };
  const r = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, headers: r.headers };
};
const cqs = (o) => new URLSearchParams(o).toString();
const cstQ = cqs({ activityId: CAU, agent: JSON.stringify(actor11), registration: reg11, stateId: 'LMS.LaunchData' });
const cld = await cxr('GET', `/xapi/activities/state?${cstQ}`);
const sid11 = cld.body?.contextTemplate?.extensions?.['https://w3id.org/xapi/cmi5/context/extensions/sessionid'];
ok(cld.status === 200 && sid11 && cld.body.launchMode === 'Normal' && cld.body.moveOn === 'CompletedAndPassed' && cld.body.masteryScore === 0.8 && cld.headers.get('x-experience-api-version') === '1.0.3', 'AU đọc LMS.LaunchData: sessionid, chế độ, moveOn, masteryScore', cld.body);
ok((await cxr('PUT', `/xapi/activities/state?${cstQ}`, { body: { x: 1 } })).status === 403, 'AU không sửa được LMS.LaunchData');
ok((await cxr('GET', `/xapi/activities/state?${cstQ}`, { ver: false })).status === 400, 'thiếu header phiên bản xAPI bị từ chối');
ok((await cxr('GET', `/xapi/activities/state?${cstQ}`, { auth: 'Basic sai' })).status === 401, 'auth-token sai bị từ chối');
const cstmt = (verb, extra = {}) => ({ actor: actor11, verb: { id: verb }, object: { id: CAU, objectType: 'Activity' }, context: { registration: reg11, extensions: { 'https://w3id.org/xapi/cmi5/context/extensions/sessionid': sid11 }, contextActivities: { category: [{ id: 'https://w3id.org/xapi/cmi5/context/categories/cmi5' }] } }, ...extra });
const cini = await cxr('POST', '/xapi/statements', { body: cstmt('http://adlnet.gov/expapi/verbs/initialized') });
ok(cini.status === 200 && /^[0-9a-f-]{36}$/.test(cini.body[0]), 'AU gửi initialized');
ok((await cxr('POST', '/xapi/statements', { body: { ...cstmt('http://adlnet.gov/expapi/verbs/initialized'), actor: { mbox: 'mailto:khac@x.vn' } } })).status === 403, 'statement mang tên người khác bị từ chối');
ok((await cxr('POST', '/xapi/statements', { body: { ...cstmt('http://adlnet.gov/expapi/verbs/completed'), context: { registration: '00000000-0000-4000-8000-000000000000' } } })).status === 403, 'sai registration bị từ chối');
ok((await cxr('POST', '/xapi/statements', { body: cstmt('https://w3id.org/xapi/adl/verbs/satisfied') })).status === 403, 'AU không tự ghi satisfied được');
ok((await cxr('POST', '/xapi/statements', { body: { actor: actor11, verb: { id: 'khong-phai-iri' }, object: { id: CAU } } })).status === 400, 'statement sai định dạng bị từ chối');
await cxr('POST', '/xapi/statements', { body: cstmt('http://adlnet.gov/expapi/verbs/completed') });
let cps = (await u11.get(`/learn/${slugX}/lessons/${cxl.body.id}/package-status`)).body;
ok(cps.completion === 'completed' && cps.done === false, 'mới completed, moveOn cần cả passed: chưa xong bài', cps);
await cxr('POST', '/xapi/statements', { body: cstmt('http://adlnet.gov/expapi/verbs/passed', { result: { score: { scaled: 0.9 }, success: true } }) });
cps = (await u11.get(`/learn/${slugX}/lessons/${cxl.body.id}/package-status`)).body;
ok(cps.done === true && cps.success === 'passed' && cps.scorePercent === 90, 'passed 90%: đủ moveOn, bài hoàn thành, có điểm', cps);
const cterm = await cxr('POST', '/xapi/statements', { body: cstmt('http://adlnet.gov/expapi/verbs/terminated', { result: { duration: 'PT2M30S' } }) });
ok(cterm.status === 200 && (await cxr('POST', '/xapi/statements', { body: cstmt('http://adlnet.gov/expapi/verbs/completed') })).status === 403, 'sau terminated không ghi thêm được');
cps = (await u11.get(`/learn/${slugX}/lessons/${cxl.body.id}/package-status`)).body;
ok(cps.totalSec === 150, 'thời lượng phiên lấy từ terminated', cps);
const cmine = await cxr('GET', `/xapi/statements?${cqs({ registration: reg11 })}`);
const cmv = cmine.body.statements?.map((x) => x.verb.id.split('/').pop());
ok(cmine.status === 200 && ['launched', 'initialized', 'completed', 'passed', 'satisfied', 'terminated'].every((v) => cmv.includes(v)), 'đọc lại được statement của chính phiên: launched và satisfied do hệ thống ghi', cmv);
ok((await u11.get(`/learn/${slugX}/grades`)).body.percent === 90 && (await u11.get(`/learn/${slugX}`)).body.completed === 1, 'điểm và tiến độ khóa tính cả bài cmi5');
// Khóa cho công cụ bên ngoài
ok((await gv.post('/admin/lrs/clients', { name: 'x', canRead: true, canWrite: true })).status === 403, 'giảng viên không tạo được khóa LRS');
const ccli = (await admin.post('/admin/lrs/clients', { name: 'Công cụ mô phỏng', canRead: true, canWrite: true })).body;
const ccliW = (await admin.post('/admin/lrs/clients', { name: 'Chỉ ghi', canRead: false, canWrite: true })).body;
const cba = (c) => 'Basic ' + Buffer.from(`${c.key}:${c.secret}`).toString('base64');
ok(ccli.key?.startsWith('lrs_') && ccli.secret?.length > 20 && !JSON.stringify((await admin.get('/admin/lrs')).body).includes(ccli.secret), 'tạo khóa LRS: mật khẩu chỉ hiện một lần');
const extS = { actor: { mbox: 'mailto:hocvien@doitac.vn', name: 'Học viên đối tác' }, verb: { id: 'http://adlnet.gov/expapi/verbs/experienced', display: { 'vi-VN': 'đã xem' } }, object: { id: 'https://doitac.vn/bai/1' } };
const ce1 = await cxr('POST', '/xapi/statements', { auth: cba(ccli), body: [extS, { ...extS, object: { id: 'https://doitac.vn/bai/2' } }] });
ok(ce1.status === 200 && ce1.body.length === 2, 'công cụ ngoài ghi 2 statement');
const csidX = '3f1b6a8e-0c4d-4c1e-9d0a-1f2e3d4c5b6a';
ok((await cxr('PUT', `/xapi/statements?statementId=${csidX}`, { auth: cba(ccli), body: extS })).status === 204 && (await cxr('PUT', `/xapi/statements?statementId=${csidX}`, { auth: cba(ccli), body: extS })).status === 204, 'PUT theo statementId; gửi lại y hệt không lỗi');
ok((await cxr('PUT', `/xapi/statements?statementId=${csidX}`, { auth: cba(ccli), body: { ...extS, object: { id: 'https://doitac.vn/khac' } } })).status === 409, 'cùng id khác nội dung: 409');
const cbyV = await cxr('GET', `/xapi/statements?${cqs({ verb: 'http://adlnet.gov/expapi/verbs/experienced', agent: JSON.stringify({ mbox: 'mailto:hocvien@doitac.vn' }) })}`, { auth: cba(ccli) });
ok(cbyV.body.statements.length === 3 && cbyV.body.statements.every((x) => x.authority?.name === 'Công cụ mô phỏng'), 'tìm statement theo động từ và người học; có authority', cbyV.body.statements.length);
await cxr('POST', '/xapi/statements', { auth: cba(ccli), body: { actor: extS.actor, verb: { id: 'http://adlnet.gov/expapi/verbs/voided' }, object: { objectType: 'StatementRef', id: csidX } } });
ok((await cxr('GET', `/xapi/statements?statementId=${csidX}`, { auth: cba(ccli) })).status === 404 && (await cxr('GET', `/xapi/statements?voidedStatementId=${csidX}`, { auth: cba(ccli) })).status === 200, 'hủy statement (voided): chỉ còn đọc theo voidedStatementId');
ok((await cxr('GET', '/xapi/statements', { auth: cba(ccliW) })).status === 403, 'khóa chỉ ghi không đọc được');
const csq = cqs({ activityId: 'https://doitac.vn/bai/1', agent: JSON.stringify(extS.actor), stateId: 'tien-do' });
await cxr('PUT', `/xapi/activities/state?${csq}`, { auth: cba(ccli), body: { trang: 3 } });
await cxr('POST', `/xapi/activities/state?${csq}`, { auth: cba(ccli), body: { diem: 7 } });
ok(JSON.stringify((await cxr('GET', `/xapi/activities/state?${csq}`, { auth: cba(ccli) })).body) === '{"trang":3,"diem":7}', 'State API: ghi, gộp, đọc');
await cxr('DELETE', `/xapi/activities/state?${csq}`, { auth: cba(ccli) });
ok((await cxr('GET', `/xapi/activities/state?${csq}`, { auth: cba(ccli) })).status === 404, 'State API: xóa');
ok((await cxr('GET', `/xapi/statements?registration=${reg11}`, { auth: cba(ccli) })).body.statements.length >= 6, 'khóa đọc được thấy statement của cmi5');
await admin.post(`/admin/lrs/clients/${ccliW.id}/revoke`);
ok((await cxr('POST', '/xapi/statements', { auth: cba(ccliW), body: extS })).status === 401, 'khóa đã thu hồi bị từ chối');
ok((await cxr('GET', '/xapi/about', { auth: null, ver: false })).body.version.includes('1.0.3'), 'about trả phiên bản xAPI');
ok(await waitFor(() => forwarded.some((f) => f.body.some((x) => x.verb?.id?.endsWith('/satisfied'))) && forwarded.some((f) => f.body.some((x) => x.object?.id?.includes('/xapi/activities/lesson/'))), 20000),
  'worker chuyển nhật ký học tập và statement cmi5 sang LRS ngoài', forwarded.length);
const cf0 = forwarded[0];
ok(cf0 && cf0.auth === 'Basic ' + Buffer.from('k:s').toString('base64') && cf0.ver === '1.0.3' && !JSON.stringify(forwarded).includes('@demo.vn'), 'chuyển tiếp có xác thực, đúng phiên bản, không lộ email người học');
const lrsInfo = (await admin.get('/admin/lrs')).body;
ok(lrsInfo.statements >= 10 && lrsInfo.clients.length >= 2, 'trang quản trị LRS có số statement và danh sách khóa');
fwdServer.close();

console.log('23. LTI 1.3: nền tảng giả lập mở khóa học, Deep Linking, gửi điểm (AGS), đồng bộ lớp (NRPS)');
const PF = 'http://127.0.0.1:4960', ISS = 'https://moodle.truong.edu.vn', CID = 'lms-tool';
const pk = await generateKeyPair('RS256', { extractable: true });
const pjwk = { ...(await exportJWK(pk.publicKey)), kid: 'nen-tang-1', alg: 'RS256', use: 'sig' };
const otherKey = await generateKeyPair('RS256');
const pfLog = { tokens: [], lineitems: [], scores: [], members: 0 };
const toolJwks = async () => createLocalJWKSet(await (await fetch(API + '/lti/jwks')).json());
const pfServer = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const u = new URL(req.url, PF);
  const json = (code, o, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/jwks') return json(200, { keys: [pjwk] });
  if (u.pathname === '/token') {
    const f = new URLSearchParams(b);
    try { const { payload } = await jwtVerify(f.get('client_assertion'), await toolJwks(), { issuer: CID, audience: PF + '/token' }); pfLog.tokens.push({ scope: f.get('scope'), sub: payload.sub }); }
    catch (e) { return json(401, { error: 'invalid_client', d: e.message }); }
    return json(200, { access_token: 'tok-' + Buffer.from(f.get('scope')).toString('base64url'), token_type: 'Bearer', expires_in: 3600 });
  }
  if (u.pathname === '/lineitems' && req.method === 'POST') { pfLog.lineitems.push(JSON.parse(b)); return json(200, { id: PF + '/lineitems/7?lop=1', ...JSON.parse(b) }); }
  if (u.pathname === '/lineitems/7/scores') { pfLog.scores.push({ auth: req.headers.authorization, type: req.headers['content-type'], q: u.search, body: JSON.parse(b) }); return json(200, {}); }
  if (u.pathname === '/members') {
    pfLog.members++;
    if (u.searchParams.get('p') === '2') return json(200, { members: [{ user_id: 'mu-46', name: 'Vũ Minh Khang', roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'] }] });
    return json(200, { id: 'x', members: [
      { user_id: 'mu-42', name: 'Ngô Bảo Châu', roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'], status: 'Active' },
      { user_id: 'mu-43', name: 'Đỗ Thùy Linh', roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'] },
      { user_id: 'mu-44', name: 'Cô Hạnh', roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor'] },
      { user_id: 'mu-45', name: 'Đã nghỉ', roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'], status: 'Inactive' },
    ] }, { link: `<${PF}/members?p=2>; rel="next"` });
  }
  json(404, {});
});
await new Promise((r) => pfServer.listen(4960, '127.0.0.1', r));
const plat = { name: 'Moodle Trường Đại học X', issuer: ISS, clientId: CID, deploymentIds: ['1'], authLoginUrl: PF + '/auth', authTokenUrl: PF + '/token', jwksUrl: PF + '/jwks' };
ok((await gv.post('/admin/lti/platforms', plat)).status === 403, 'giảng viên không đăng ký nền tảng LTI được');
const pfReg = await admin.post('/admin/lti/platforms', plat);
ok(pfReg.status === 201 && (await admin.post('/admin/lti/platforms', plat)).status === 400, 'quản trị đăng ký nền tảng; đăng ký trùng bị từ chối');
const ltiInfo = (await admin.get('/admin/lti')).body;
ok(ltiInfo.tool.launchUrl === 'http://localhost:3000/api/lti/launch' && ltiInfo.tool.jwksUrl.endsWith('/api/lti/jwks'), 'trang LTI có địa chỉ cấu hình cho nền tảng', ltiInfo.tool);
const jw = (await anon.get('/lti/jwks')).body;
ok(jw.keys.length === 1 && jw.keys[0].kty === 'RSA' && jw.keys[0].n && !jw.keys[0].d && !jw.keys[0].p, 'JWKS của công cụ chỉ có khóa công khai');
const ltiTarget = `http://localhost:3000/courses/${slugSc}`;
const ltiLogin = async (extra = {}) => {
  const r = await anon.get(`/lti/login?${new URLSearchParams({ iss: ISS, login_hint: 'hint-1', target_link_uri: ltiTarget, client_id: CID, lti_deployment_id: '1', ...extra })}`, { raw: true });
  const loc = r.headers.get('location');
  return { status: r.status, url: loc ? new URL(loc) : null };
};
const lg = await ltiLogin();
ok(lg.status === 302 && lg.url.origin === PF && lg.url.pathname === '/auth' && lg.url.searchParams.get('redirect_uri') === 'http://localhost:3000/api/lti/launch' && lg.url.searchParams.get('response_mode') === 'form_post' && lg.url.searchParams.get('state') && lg.url.searchParams.get('nonce'), 'đăng nhập OIDC: chuyển về nền tảng kèm state, nonce, redirect_uri', lg.url?.search);
ok((await ltiLogin({ iss: 'https://la.example' })).status === 403, 'nền tảng chưa đăng ký bị từ chối');
const LC = { mt: 'https://purl.imsglobal.org/spec/lti/claim/message_type', v: 'https://purl.imsglobal.org/spec/lti/claim/version', dep: 'https://purl.imsglobal.org/spec/lti/claim/deployment_id', tl: 'https://purl.imsglobal.org/spec/lti/claim/target_link_uri', rl: 'https://purl.imsglobal.org/spec/lti/claim/resource_link', ro: 'https://purl.imsglobal.org/spec/lti/claim/roles', ctx: 'https://purl.imsglobal.org/spec/lti/claim/context', ags: 'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint', nr: 'https://purl.imsglobal.org/spec/lti-nrps/claim/namesroleservice', dl: 'https://purl.imsglobal.org/spec/lti-dl/claim/deep_linking_settings' };
const LEARNER = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner', TEACHER = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor';
const idToken = async (nonce, claims = {}, { key = pk.privateKey, kid = 'nen-tang-1', exp = '5m' } = {}) => new SignJWT({
  nonce, [LC.mt]: 'LtiResourceLinkRequest', [LC.v]: '1.3.0', [LC.dep]: '1', [LC.tl]: ltiTarget, [LC.rl]: { id: 'rl-1', title: 'Bảo mật cơ bản' }, [LC.ro]: [LEARNER],
  [LC.ctx]: { id: 'lop-it1', title: 'Lớp IT1 K66' }, name: 'Ngô Bảo Châu',
  [LC.ags]: { scope: ['https://purl.imsglobal.org/spec/lti-ags/scope/lineitem', 'https://purl.imsglobal.org/spec/lti-ags/scope/score'], lineitems: PF + '/lineitems' },
  [LC.nr]: { context_memberships_url: PF + '/members', service_versions: ['2.0'] }, ...claims,
}).setProtectedHeader({ alg: 'RS256', kid }).setIssuer(ISS).setAudience(CID).setSubject(claims.sub ?? 'mu-42').setIssuedAt().setExpirationTime(exp).sign(key);
const ltiLaunch = async (token, state) => fetch(API + '/lti/launch', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ id_token: token, state }), redirect: 'manual' });
{ // Khóa chưa được quản trị mở cho nền tảng: không vào được, kể cả khi giáo viên tự ghi tên khóa trả phí vào tham số custom
  const g0 = await ltiLogin();
  const r0 = await ltiLaunch(await idToken(g0.url.searchParams.get('nonce')), g0.url.searchParams.get('state'));
  const g1 = await ltiLogin();
  const r1 = await ltiLaunch(await idToken(g1.url.searchParams.get('nonce'), { 'https://purl.imsglobal.org/spec/lti/claim/custom': { course: 'lap-trinh-nestjs-thuc-chien' } }), g1.url.searchParams.get('state'));
  ok(r0.status === 403 && r1.status === 403, 'khóa chưa được mở cho nền tảng (kể cả khóa trả phí ghi trong tham số custom) bị từ chối', [r0.status, r1.status]);
  ok((await admin.patch(`/admin/lti/platforms/${pfReg.body.id}`, { allowedCourseIds: [sc.body.id] })).status === 200
    && (await admin.get('/admin/lti')).body.platforms[0].allowedCourseIds.includes(sc.body.id), 'quản trị chọn khóa được mở cho nền tảng');
  const g2 = await ltiLogin();
  const r2 = await ltiLaunch(await idToken(g2.url.searchParams.get('nonce'), { sub: 'mu-paid', 'https://purl.imsglobal.org/spec/lti/claim/custom': { course: 'lap-trinh-nestjs-thuc-chien' } }), g2.url.searchParams.get('state'));
  ok(r2.status === 403, 'khóa trả phí ngoài danh sách vẫn bị từ chối sau khi mở khóa khác', r2.status);
}
const lgx = await ltiLogin();
const st1 = lgx.url.searchParams.get('state'), no1 = lgx.url.searchParams.get('nonce');
const tk1 = await idToken(no1);
const la = await ltiLaunch(tk1, st1);
const laCookie = (la.headers.get('set-cookie') ?? '').split(';')[0];
ok(la.status === 303 && la.headers.get('location') === `http://localhost:3000/learn/${slugSc}` && laCookie.startsWith('lms_sid='), 'mở từ nền tảng: tạo phiên, chuyển vào trang học', [la.status, la.headers.get('location')]);
const ltiU = client();
const meL = (await fetch(API + '/auth/me', { headers: { cookie: laCookie } }).then((r) => r.json())).user;
ok(meL.fullName === 'Ngô Bảo Châu' && /@lti\.invalid$/.test(meL.email) && meL.role === 'LEARNER', 'tài khoản riêng theo người dùng của nền tảng', meL);
const lrn = await fetch(`${API}/learn/${slugSc}`, { headers: { cookie: laCookie } });
ok(lrn.status === 200, 'học viên từ nền tảng được ghi danh vào khóa');
ok((await ltiLaunch(tk1, st1)).status === 401, 'gửi lại cùng state bị từ chối');
let g2 = await ltiLogin();
ok((await ltiLaunch(await idToken('nonce-khac'), g2.url.searchParams.get('state'))).status === 401, 'nonce không khớp bị từ chối');
g2 = await ltiLogin();
ok((await ltiLaunch(await idToken(g2.url.searchParams.get('nonce'), {}, { key: otherKey.privateKey }), g2.url.searchParams.get('state'))).status === 401, 'chữ ký không phải của nền tảng bị từ chối');
g2 = await ltiLogin();
ok((await ltiLaunch(await idToken(g2.url.searchParams.get('nonce'), { [LC.dep]: 'la' }), g2.url.searchParams.get('state'))).status === 403, 'deployment chưa đăng ký bị từ chối');
g2 = await ltiLogin();
ok((await ltiLaunch(await idToken(g2.url.searchParams.get('nonce'), {}, { exp: Math.floor(Date.now() / 1000) - 300 }), g2.url.searchParams.get('state'))).status === 401, 'id_token hết hạn bị từ chối');
g2 = await ltiLogin();
const la2 = await ltiLaunch(await idToken(g2.url.searchParams.get('nonce'), { sub: 'mu-99', email: 'admin@demo.vn', name: 'Kẻ mạo danh' }), g2.url.searchParams.get('state'));
const me2 = (await fetch(API + '/auth/me', { headers: { cookie: (la2.headers.get('set-cookie') ?? '').split(';')[0] } }).then((r) => r.json())).user;
ok(me2.role === 'LEARNER' && me2.email !== 'admin@demo.vn' && me2.fullName === 'Kẻ mạo danh', 'email do nền tảng báo không chiếm được tài khoản có sẵn', me2);
// Học xong 2 bài gói để có điểm, worker gửi điểm về nền tảng
for (const lid of [p12.body.id, p04.body.id]) {
  const lesson = await fetch(`${API}/learn/${slugSc}/lessons/${lid}`, { headers: { cookie: laCookie } }).then((r) => r.json());
  const b = new URL(lesson.package.launchUrl).pathname;
  await anon.get(`${b}init`);
  const vals = lesson.package.standard === 'SCORM12' ? { 'cmi.core.lesson_status': 'passed', 'cmi.core.score.raw': '80' } : { 'cmi.completion_status': 'completed', 'cmi.success_status': 'passed', 'cmi.score.scaled': '1' };
  await anon.post(`${b}commit`, { values: vals, finish: true, elapsedSec: 30 }, { csrf: false });
}
ok(await waitFor(() => pfLog.scores.some((s) => s.body.userId === 'mu-42' && s.body.activityProgress === 'Completed'), 25000), 'worker gửi điểm về nền tảng khi học xong (AGS)', pfLog.scores.map((s) => s.body));
const sc42 = pfLog.scores.filter((s) => s.body.userId === 'mu-42').pop();
ok(sc42.body.scoreGiven === 90 && sc42.body.scoreMaximum === 100 && sc42.body.gradingProgress === 'FullyGraded' && sc42.q === '?lop=1' && sc42.type === 'application/vnd.ims.lis.v1.score+json' && /^Bearer tok-/.test(sc42.auth), 'điểm gửi đúng định dạng AGS: 90/100, hoàn thành, có token', sc42);
ok(pfLog.lineitems.length === 1 && pfLog.lineitems[0].scoreMaximum === 100 && pfLog.tokens.every((t) => t.sub === CID), 'tự tạo cột điểm một lần; xin token bằng JWT ký bằng khóa công cụ');
// Đồng bộ lớp
const linkId = (await admin.get('/admin/lti')).body.links[0].id;
const syn = await admin.post(`/admin/lti/links/${linkId}/sync`);
ok(syn.status === 201 && syn.body.seen === 3 && syn.body.added === 2 && pfLog.members === 2, 'đồng bộ danh sách lớp: đọc 2 trang, ghi danh 2 học viên mới, bỏ qua giảng viên và người đã nghỉ', syn.body);
const ltiInfo2 = (await admin.get('/admin/lti')).body.links.find((l) => l.id === linkId);
ok(ltiInfo2.members === 4 && ltiInfo2.ags && ltiInfo2.nrps && ltiInfo2.contextTitle === 'Lớp IT1 K66' && ltiInfo2.lastSyncAt, 'trang LTI: liên kết, lớp, số học viên, có gửi điểm và đồng bộ lớp', ltiInfo2);
// Deep Linking
g2 = await ltiLogin();
const dlTok = await idToken(g2.url.searchParams.get('nonce'), { [LC.mt]: 'LtiDeepLinkingRequest', [LC.ro]: [TEACHER], [LC.rl]: undefined, [LC.dl]: { deep_link_return_url: PF + '/dl-return', accept_types: ['ltiResourceLink'], data: 'du-lieu-tra-ve' }, sub: 'mu-44' });
const dlR = await ltiLaunch(dlTok, g2.url.searchParams.get('state'));
const dlLoc = dlR.headers.get('location') ?? '';
ok(dlR.status === 303 && /^http:\/\/localhost:3000\/api\/lti\/deep-link\/[\w-]+$/.test(dlLoc), 'Deep Linking: giảng viên được đưa tới trang chọn khóa', dlLoc);
const l3_dlPath = new URL(dlLoc).pathname.replace(/^\/api/, '');
const dlHtml = await (await fetch(API + l3_dlPath)).text();
ok(dlHtml.includes('Khóa SCORM kiểm thử') && dlHtml.includes(`value="${slugSc}"`), 'trang chọn liệt kê khóa đã xuất bản');
const dlPost = await (await fetch(API + l3_dlPath, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `course=${slugSc}` })).text();
const jwtVal = /name="JWT" value="([^"]+)"/.exec(dlPost)?.[1];
const { payload: dlp } = await jwtVerify(jwtVal, await toolJwks(), { issuer: CID, audience: ISS });
const item = dlp['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'][0];
ok(dlPost.includes(`action="${PF}/dl-return"`) && dlp[LC.mt] === 'LtiDeepLinkingResponse' && dlp['https://purl.imsglobal.org/spec/lti-dl/claim/data'] === 'du-lieu-tra-ve' && item.type === 'ltiResourceLink' && item.custom.course === slugSc && item.lineItem.scoreMaximum === 100,
  'trả về nền tảng JWT ký bằng khóa công cụ: liên kết tới khóa, cột điểm, data gốc', item);
ok((await fetch(API + l3_dlPath)).status === 404, 'phiên chọn dùng một lần');
g2 = await ltiLogin();
ok((await ltiLaunch(await idToken(g2.url.searchParams.get('nonce'), { [LC.mt]: 'LtiDeepLinkingRequest', [LC.dl]: { deep_link_return_url: PF + '/dl-return' } }), g2.url.searchParams.get('state'))).status === 403, 'học viên không mở được trang chọn nội dung');
await admin.patch(`/admin/lti/platforms/${pfReg.body.id}`, { active: false });
ok((await ltiLogin()).status === 403, 'tắt nền tảng thì không mở được nữa');
pfServer.close();

console.log('24. Common Cartridge 1.3: xuất khóa, kiểm tra gói, nhập lại, nhập gói kiểu Moodle');
await gv.patch(`/admin/lessons/${intro.body.id}`, { body: '## Git là gì\n\nGit lưu **lịch sử** thay đổi.\n\n- Nhanh\n- Phân tán' });
await gv.post(`/admin/lessons/${intro.body.id}/resources`, undefined, { form: form('Tóm tắt lệnh.pdf', '%PDF-1.4\n% tom tat\n', 'application/pdf', { title: 'Tóm tắt lệnh' }) });
const chk = (await gv.get(`/admin/courses/${ecId}/export-check`)).body;
ok(chk.sizeBytes > 1000 && chk.skipped.some((x) => /ghép đôi hoặc sắp xếp/.test(x)) && chk.skipped.some((x) => /rút đề/.test(x)), 'xem trước khi xuất: báo phần không chuyển được', chk.skipped);
ok((await gv2.get(`/admin/courses/${ecId}/export-check`)).status === 403, 'giảng viên khác không xuất được khóa này');
const ccRes = await gv.get(`/admin/courses/${ecId}/export.imscc`, { raw: true });
const ccBuf = Buffer.from(await ccRes.arrayBuffer());
ok(ccRes.status === 200 && /\.imscc/.test(ccRes.headers.get('content-disposition') ?? ''), 'tải gói .imscc');
const ccZip = await JSZip.loadAsync(ccBuf);
const ccMan = await ccZip.file('imsmanifest.xml').async('string');
ok(ccMan.includes('<schemaversion>1.3.0</schemaversion>') && ccMan.includes('imsccv1p3') && ccMan.includes('Kiểm thử đánh giá') && ccMan.includes('Chương mở sau'), 'manifest CC 1.3: tên khóa, các chương', ccMan.slice(0, 200));
ok(/type="imsqti_xmlv1p2\/imscc_xmlv1p3\/assessment"/.test(ccMan) && /type="webcontent" href="R\d+\/bai\.html"/.test(ccMan), 'có tài nguyên bài kiểm tra QTI và trang HTML');
const ccFiles = Object.keys(ccZip.files);
const qtiName = ccFiles.find((f) => f.endsWith('assessment.xml'));
const qtiXml = await ccZip.file(qtiName).async('string');
ok(['cc.true_false.v0p1', 'cc.fib.v0p1', 'cc.essay.v0p1', 'cc.exam.v0p1'].every((p) => qtiXml.includes(p)) && !qtiXml.includes('Ghép lệnh'), 'QTI 1.2 theo hồ sơ CC: đúng sai, điền khuyết, tự luận; bỏ câu ghép đôi', qtiXml.slice(0, 120));
const introHtml = await ccZip.file(ccFiles.find((f) => f.endsWith('bai.html') && false) ?? ccFiles.filter((f) => f.endsWith('bai.html'))[0]).async('string');
const htmlFiles = await Promise.all(ccFiles.filter((f) => f.endsWith('bai.html')).map((f) => ccZip.file(f).async('string')));
const docIntro = htmlFiles.find((h) => h.includes('Git là gì'));
ok(docIntro && docIntro.includes('<strong>lịch sử</strong>') && docIntro.includes('tep/T%C3%B3m%20t%E1%BA%AFt%20l%E1%BB%87nh.pdf') && ccFiles.some((f) => f.endsWith('/tep/Tóm tắt lệnh.pdf')), 'bài đọc thành HTML, tài liệu đính kèm đi kèm trang', docIntro?.slice(0, 200));
void introHtml;
// Nhập lại chính gói vừa xuất
const c4_imp = await gv.post('/admin/courses/import-cc', undefined, { form: form('khoa.imscc', ccBuf, 'application/zip') });
ok(c4_imp.status === 201 && c4_imp.body.sections === 2 && c4_imp.body.lessons >= 4 && c4_imp.body.questions === 3, 'nhập lại gói: tạo khóa nháp mới đủ chương, bài, câu hỏi', c4_imp.body);
const impC = (await gv.get(`/admin/courses/${c4_imp.body.id}`)).body;
const impLessons = impC.sections.flatMap((x) => x.lessons);
const impQuiz = impLessons.find((l) => l.kind === 'QUIZ');
const impIntro = impLessons.find((l) => l.title === 'Đọc trước');
ok(impC.status === 'DRAFT' && impC.ownerId && impQuiz.quiz.questions.map((q) => q.kind).sort().join() === ['FILL_BLANK', 'SHORT_ANSWER', 'TRUE_FALSE'].sort().join() && impIntro.body.includes('lịch sử') && impIntro.resources[0]?.filename === 'Tóm tắt lệnh.pdf',
  'khóa nhập: bài kiểm tra giữ câu đúng sai, điền khuyết, tự luận; bài đọc giữ nội dung và tài liệu', { kinds: impQuiz.quiz.questions.map((q) => q.kind), res: impIntro.resources });
const tf = impQuiz.quiz.questions.find((q) => q.kind === 'TRUE_FALSE'), fb = impQuiz.quiz.questions.find((q) => q.kind === 'FILL_BLANK');
ok(tf.correct[0] === 'true' && fb.correct.includes('init'), 'đáp án đúng giữ nguyên sau khi xuất rồi nhập', [tf.correct, fb.correct]);
// Gói kiểu Moodle: CC 1.1, liên kết web, chủ đề thảo luận, câu nhiều đáp án, tệp lẻ
const moodle = await zipOf({
  'imsmanifest.xml': `<?xml version="1.0"?><manifest identifier="m" xmlns="http://www.imsglobal.org/xsd/imsccv1p1/imscp_v1p1"><metadata><schema>IMS Common Cartridge</schema><schemaversion>1.1.0</schemaversion><lom xmlns="http://ltsc.ieee.org/xsd/imsccv1p1/LOM/manifest"><general><title><string>Mạng máy tính (Moodle)</string></title></general></lom></metadata>
<organizations><organization identifier="o" structure="rooted-hierarchy"><item identifier="root"><item identifier="t1"><title>Tuần 1</title><item identifier="i1" identifierref="r1"><title>Bài giảng tuần 1</title></item><item identifier="i2" identifierref="r2"><title>Trang tham khảo</title></item><item identifier="i3" identifierref="r3"><title>Thảo luận</title></item></item>
<item identifier="t2"><title>Tuần 2</title><item identifier="i4" identifierref="r4"><title>Kiểm tra tuần 2</title></item><item identifier="i5" identifierref="r5"><title>Slide</title></item><item identifier="i6" identifierref="r6"><title>Lạ</title></item></item></item></organization></organizations>
<resources><resource identifier="r1" type="webcontent" href="web/tuan1.html"><file href="web/tuan1.html"/></resource>
<resource identifier="r2" type="imswl_xmlv1p1"><file href="wl.xml"/></resource><resource identifier="r3" type="imsdt_xmlv1p1"><file href="dt.xml"/></resource>
<resource identifier="r4" type="imsqti_xmlv1p2/imscc_xmlv1p1/assessment"><file href="q/a.xml"/></resource><resource identifier="r5" type="webcontent" href="web/slide.pdf"><file href="web/slide.pdf"/></resource><resource identifier="r6" type="associatedcontent/imscc_xmlv1p1/learning-application-resource"><file href="x.xml"/></resource></resources></manifest>`,
  'web/tuan1.html': '<html><body><h1>Bài giảng tuần 1</h1><p>Mô hình <b>OSI</b> có 7 tầng.</p><script>alert(1)</script></body></html>',
  'wl.xml': '<webLink xmlns="http://www.imsglobal.org/xsd/imsccv1p1/imswl_v1p1"><title>RFC 791</title><url href="https://www.rfc-editor.org/rfc/rfc791"/></webLink>',
  'dt.xml': '<topic xmlns="http://www.imsglobal.org/xsd/imsccv1p1/imsdt_v1p1"><title>Thảo luận</title><text texttype="text/html">&lt;p&gt;Chia sẻ về TCP&lt;/p&gt;</text></topic>',
  'q/a.xml': `<questestinterop xmlns="http://www.imsglobal.org/xsd/ims_qtiasiv1p2"><assessment ident="a" title="Kiểm tra"><qtimetadata><qtimetadatafield><fieldlabel>cc_profile</fieldlabel><fieldentry>cc.exam.v0p1</fieldentry></qtimetadatafield><qtimetadatafield><fieldlabel>qmd_timelimit</fieldlabel><fieldentry>15</fieldentry></qtimetadatafield></qtimetadata><section ident="s">
<item ident="q1"><itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>cc_profile</fieldlabel><fieldentry>cc.multiple_response.v0p1</fieldentry></qtimetadatafield><qtimetadatafield><fieldlabel>cc_weighting</fieldlabel><fieldentry>2</fieldentry></qtimetadatafield></qtimetadata></itemmetadata><presentation><material><mattext texttype="text/html">&lt;p&gt;Giao thức tầng giao vận?&lt;/p&gt;</mattext></material><response_lid ident="r" rcardinality="Multiple"><render_choice><response_label ident="A"><material><mattext>TCP</mattext></material></response_label><response_label ident="B"><material><mattext>UDP</mattext></material></response_label><response_label ident="C"><material><mattext>IP</mattext></material></response_label></render_choice></response_lid></presentation>
<resprocessing><outcomes><decvar varname="SCORE"/></outcomes><respcondition continue="No"><conditionvar><and><varequal respident="r">A</varequal><varequal respident="r">B</varequal><not><varequal respident="r">C</varequal></not></and></conditionvar><setvar action="Set" varname="SCORE">100</setvar></respcondition></resprocessing></item>
<item ident="q2"><itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>cc_profile</fieldlabel><fieldentry>cc.pattern_match.v0p1</fieldentry></qtimetadatafield></qtimetadata></itemmetadata><presentation><material><mattext>x</mattext></material></presentation></item>
</section></assessment></questestinterop>`,
  'web/slide.pdf': '%PDF-1.4 slide',
});
const imp2 = await gv.post('/admin/courses/import-cc', undefined, { form: form('mang.imscc', moodle, 'application/zip') });
ok(imp2.status === 201 && imp2.body.title === 'Mạng máy tính (Moodle)' && imp2.body.sections === 2 && imp2.body.lessons === 5 && imp2.body.skipped.some((x) => /chưa hỗ trợ/.test(x)), 'nhập gói CC 1.1 kiểu Moodle: 2 tuần, 5 bài, báo phần bỏ qua', imp2.body);
const c4_m2 = (await gv.get(`/admin/courses/${imp2.body.id}`)).body.sections.flatMap((x) => x.lessons);
const mq = c4_m2.find((l) => l.kind === 'QUIZ');
ok(mq.quiz.timeLimitSec === 900 && mq.quiz.questions.length === 1 && mq.quiz.questions[0].kind === 'MULTIPLE' && mq.quiz.questions[0].correct.sort().join() === 'A,B' && mq.quiz.questions[0].points === 2, 'câu nhiều đáp án, điểm, thời gian làm bài từ QTI', mq.quiz);
ok(c4_m2.find((l) => l.title === 'Trang tham khảo').body.includes('https://www.rfc-editor.org/rfc/rfc791') && c4_m2.find((l) => l.title === 'Thảo luận').body.includes('Chia sẻ về TCP') && c4_m2.find((l) => l.title === 'Slide').resources[0]?.filename === 'slide.pdf', 'liên kết web, chủ đề thảo luận, tệp lẻ thành bài đọc');
const prevM = (await gv.post('/admin/markdown/preview', { body: c4_m2[0].body })).body.html;
ok(prevM.includes('Mô hình') && prevM.includes('OSI') && !prevM.includes('<script') && !prevM.includes('alert'), 'nội dung HTML nhập vào được lọc mã độc khi hiển thị', prevM);
ok((await gv.post('/admin/courses/import-cc', undefined, { form: form('x.imscc', await zipOf({ 'a.txt': 'x' }), 'application/zip') })).body.message?.includes('imsmanifest'), 'gói thiếu manifest bị từ chối');
ok((await gv.post('/admin/courses/import-cc', undefined, { form: form('x.imscc', await zipOf({ 'imsmanifest.xml': '<manifest/>', '../x': 'y' }), 'application/zip') })).status === 400, 'gói có đường dẫn ../ bị từ chối');

console.log('25. Open Badges 3.0: chứng nhận số ký VC-JWT cho chứng chỉ');
ok(await waitFor(async () => (await u10.get('/me/certificates')).body.length >= 1), 'học viên khóa SCORM đã có chứng chỉ');
const ob = (await u10.get('/me/certificates')).body[0];
const obJson = await anon.get(`/badges/${ob.code}`, { raw: true });
const vc = JSON.parse(await obJson.text());
ok(obJson.status === 200 && /application\/vc\+ld\+json/.test(obJson.headers.get('content-type')) && vc['@context'][0] === 'https://www.w3.org/ns/credentials/v2' && vc['@context'][1].includes('ob/v3p0') && vc.type.join() === 'VerifiableCredential,OpenBadgeCredential', 'chứng nhận JSON-LD theo Open Badges 3.0', vc['@context']);
const ach = vc.credentialSubject.achievement;
ok(vc.issuer.id === 'http://localhost:3000/api/badges/issuer' && vc.validFrom && ach.type[0] === 'Achievement' && ach.name === 'Khóa SCORM kiểm thử' && ach.criteria.narrative && ach.image.id.endsWith('/image.svg'), 'có người cấp, thời điểm, thành tích, tiêu chí, ảnh huy hiệu', ach);
const idEmail = vc.credentialSubject.identifier.find((x) => x.identityType === 'emailAddress');
const u10me = (await u10.get('/auth/me')).body.user;
const { createHash } = await import('node:crypto');
ok(idEmail.hashed === true && idEmail.identityHash === 'sha256$' + createHash('sha256').update(u10me.email.toLowerCase() + idEmail.salt).digest('hex') && !JSON.stringify(vc).includes(u10me.email), 'người học định danh bằng email đã băm kèm muối, không lộ email');
ok(vc.credentialSubject.identifier.some((x) => x.identityType === 'name' && x.identityHash === 'Học viên SCORM'), 'có họ tên như trên chứng chỉ');
const jwtRes = await anon.get(`/badges/${ob.code}/jwt`, { raw: true });
const obJwt = await jwtRes.text();
const obKeys = createLocalJWKSet((await anon.get('/badges/jwks')).body);
const { payload: obp, protectedHeader: obh } = await jwtVerify(obJwt, obKeys, { issuer: 'http://localhost:3000/api/badges/issuer' });
ok(jwtRes.status === 200 && /attachment/.test(jwtRes.headers.get('content-disposition')) && obh.alg === 'RS256' && obp.vc.id === vc.id && obp.jti === vc.id && obp.sub.endsWith(`/certificates/${ob.code}`) && obp.nbf, 'VC-JWT ký RS256, kiểm tra được bằng JWKS công khai', obh);
const parts = obJwt.split('.');
const forged = [parts[0], Buffer.from(JSON.stringify({ ...obp, vc: { ...obp.vc, credentialSubject: { ...obp.vc.credentialSubject, achievement: { ...obp.vc.credentialSubject.achievement, name: 'Tiến sĩ' } } } })).toString('base64url'), parts[2]].join('.');
let forgedOk = true; try { await jwtVerify(forged, obKeys); } catch { forgedOk = false; }
ok(!forgedOk, 'sửa nội dung huy hiệu thì chữ ký không còn khớp');
ok((await anon.get(`/badges/${ob.code}/verify`)).body.valid === true, 'trang kiểm tra huy hiệu báo hợp lệ');
ok((await anon.get('/badges/issuer')).body.type[0] === 'Profile' && (await anon.get(`/badges/achievements/${sc.body.id}`)).body.achievementType === 'Course', 'hồ sơ người cấp và thành tích công khai');
const svg = await anon.get(`/badges/achievements/${sc.body.id}/image.svg`, { raw: true });
ok(svg.headers.get('content-type').startsWith('image/svg+xml') && (await svg.text()).includes('HOÀN THÀNH KHÓA HỌC'), 'ảnh huy hiệu SVG');
ok((await anon.get('/badges/KHONG-CO')).status === 404 && (await anon.get(`/certificates/${ob.code}`)).body.courseId === sc.body.id, 'mã sai báo không có; trang chứng chỉ có mã khóa để hiện huy hiệu');

console.log('26. Hỗ trợ tiếp cận: cộng thêm thời gian làm bài kiểm tra tính giờ (WCAG 2.2.1)');
const u26 = await newLearner('Học viên cần thêm giờ');
await u26.post(`/courses/${SEC}/enroll-free`);
const u26id = (await u26.get('/auth/me')).body.user.id;
const q26 = (await u26.get(`/learn/${SEC}/lessons/${quizL.id}`)).body.quiz;
ok((await gv.patch(`/admin/users/${u26id}/extra-time`, { percent: 50 })).status === 403, 'giảng viên không tự cộng giờ được (chỉ quản trị)');
ok((await admin.patch(`/admin/users/${u26id}/extra-time`, { percent: 37 })).status === 400, 'chỉ nhận mức cộng thêm định sẵn');
ok((await admin.patch(`/admin/users/${u26id}/extra-time`, { percent: 50 })).status === 200, 'quản trị cộng thêm 50% thời gian');
ok((await admin.get('/admin/users')).body.find((x) => x.id === u26id).extraTimePercent === 50, 'danh sách người dùng hiện mức cộng thêm');
const q26b = (await u26.get(`/learn/${SEC}/lessons/${quizL.id}`)).body.quiz;
ok(q26b.extraTimePercent === 50 && q26b.timeLimitSec === Math.round(q26.timeLimitSec * 1.5), 'học viên thấy thời gian làm bài đã cộng', [q26.timeLimitSec, q26b.timeLimitSec]);
const a26 = (await u26.post(`/learn/${SEC}/lessons/${quizL.id}/attempts`)).body;
const s26 = (new Date(a26.deadlineAt) - new Date(a26.serverNow)) / 1000;
ok(Math.abs(s26 - q26b.timeLimitSec) < 5, 'hạn nộp của lượt làm tính cả thời gian cộng thêm', s26);
ok((await admin.get('/admin/audit')).body.some((x) => x.action === 'user.extraTime' && x.entityId === u26id), 'ghi nhật ký thao tác');

console.log('27. Bảo mật đợt 1: tên miền vào, xác thực hai lớp, mật khẩu, xác minh email, hoàn tiền, tệp nén độc');
// a) Nginx ghi header X-LMS-Edge theo tên miền; API chỉ phục vụ /admin qua quantri, /pkg và /xapi qua noidung
const edgeGet = async (c, path, edge) => (await fetch(API + path, { headers: { cookie: c ? c.cookie : '', 'x-lms-edge': edge, 'x-forwarded-for': '10.27.0.1' } })).status;
const adminCookie = { cookie: '' };
{ const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lms-csrf': '1', 'x-forwarded-for': '10.27.0.2' }, body: JSON.stringify({ email: 'admin@demo.vn', password: 'Demo@1234' }) });
  adminCookie.cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]; }
ok(await edgeGet(adminCookie, '/admin/users', 'public') === 404 && await edgeGet(adminCookie, '/admin/users', 'backoffice') === 200,
  'API quản trị: trả 404 khi đi vào qua tên miền học viên, chạy khi đi qua tên miền quản trị');
ok(await edgeGet(null, '/xapi/about', 'public') === 404 && await edgeGet(null, '/xapi/about', 'backoffice') === 404 && await edgeGet(null, '/xapi/about', 'content') === 200,
  'kho xAPI chỉ trả lời qua miền nội dung');
ok(await edgeGet(null, '/pkg/abc/c/index.html', 'public') === 404 && await edgeGet(null, '/courses', 'content') === 404 && await edgeGet(null, '/docs-json', 'public') === 404 && await edgeGet(null, '/courses', 'public') === 200,
  'gói SCORM không phục vụ trên tên miền học viên; miền nội dung không phục vụ API khác; tài liệu API ẩn với bên ngoài');
ok(await edgeGet(null, '/courses', 'la') === 404, 'giá trị header lạ bị từ chối');

// b) Xác thực hai lớp (TOTP)
const b32d = (s) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0; const out = []; for (const ch of s) { v = (v << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const totp = (secret, offset = 0) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset)); const h = createHmac('sha1', b32d(secret)).update(c).digest(); const o = h[19] & 15; return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0'); };
const st27 = await newLearner('Nhân viên bảo mật');
const st27id = (await admin.get(`/admin/users?q=${encodeURIComponent(st27.email)}`)).body[0].id;
await admin.patch(`/admin/users/${st27id}/role`, { role: 'INSTRUCTOR' });
const s27 = await login(st27.email, 'HocTot#2026');
const me27 = (await s27.get('/auth/me')).body;
ok(me27.mfa && me27.mfa.enabled === false && me27.mfa.required === false && (await s27.get('/admin/courses')).status === 200, 'chưa bật TOTP: máy lập trình (STAFF_MFA optional) vẫn vào được', me27.mfa);
const setup27 = await s27.post('/auth/totp/setup');
ok(setup27.status === 201 && /^[A-Z2-7]{32}$/.test(setup27.body.secret) && setup27.body.otpauthUrl.startsWith('otpauth://totp/') && setup27.body.qrDataUrl.startsWith('data:image/png'), 'tạo khóa TOTP kèm mã QR', setup27.body.otpauthUrl);
ok((await s27.post('/auth/totp/enable', { code: '000000' })).status === 400, 'mã sai không bật được');
ok((await s27.post('/auth/totp/enable', { code: totp(setup27.body.secret) })).status === 201, 'nhập đúng mã thì bật TOTP');
ok((await s27.get('/auth/me')).body.mfa.enabled && (await s27.get('/auth/me')).body.mfa.verified, 'phiên hiện tại tính là đã xác thực');
ok((await s27.post('/auth/totp/setup')).status === 409, 'đã bật thì không tạo khóa mới được (phải nhờ quản trị đặt lại)');
const c27 = client();
const l27 = await c27.post('/auth/login', { email: st27.email, password: 'HocTot#2026' });
ok(l27.status === 201 && l27.body.mfa === 'totp' && l27.body.ticket && !(await c27.get('/auth/me')).body.user, 'đã bật TOTP: đăng nhập trả vé bước 2, chưa tạo phiên', l27.body);
ok((await c27.post('/auth/login/totp', { ticket: l27.body.ticket, code: '123456' })).status === 401, 'mã sai ở bước 2 bị từ chối');
const code27 = totp(setup27.body.secret, 1);
ok((await c27.post('/auth/login/totp', { ticket: l27.body.ticket, code: code27 })).status === 201 && (await c27.get('/admin/courses')).status === 200, 'nhập đúng mã thì vào được back-office');
const c27b = client();
const l27b = await c27b.post('/auth/login', { email: st27.email, password: 'HocTot#2026' });
ok((await c27b.post('/auth/login/totp', { ticket: l27b.body.ticket, code: code27 })).status === 401, 'mã đã dùng không dùng lại được');
const c27c = client();
const l27c = await c27c.post('/auth/login', { email: st27.email, password: 'HocTot#2026' });
for (let i = 0; i < 4; i++) await c27c.post('/auth/login/totp', { ticket: l27c.body.ticket, code: '111111' });
const last27 = await c27c.post('/auth/login/totp', { ticket: l27c.body.ticket, code: '111111' });
ok(last27.status === 401 && (await c27c.post('/auth/login/totp', { ticket: l27c.body.ticket, code: totp(setup27.body.secret, 1) })).status === 401, 'sai 5 lần thì vé đăng nhập bị hủy');
ok((await s27.post(`/admin/users/${st27id}/totp-reset`)).status === 403, 'giảng viên không đặt lại TOTP được');
ok((await admin.post(`/admin/users/${(await admin.get('/auth/me')).body.user.id}/totp-reset`)).status === 403, 'quản trị không tự đặt lại TOTP của mình');
ok((await admin.post(`/admin/users/${st27id}/totp-reset`)).status === 201 && !(await c27.get('/auth/me')).body.user, 'quản trị đặt lại TOTP: người đó bị đăng xuất mọi thiết bị');
const l27d = await client().post('/auth/login', { email: st27.email, password: 'HocTot#2026' });
ok(l27d.status === 201 && !l27d.body.mfa, 'sau khi đặt lại, đăng nhập không cần mã (phải bật lại)');
ok((await admin.get('/admin/audit')).body.some((x) => x.action === 'auth.totp_reset' && x.entityId === st27id), 'ghi nhật ký đặt lại TOTP');

// c) Xác minh email
const mailTo = async (to, re) => { let m; await waitFor(async () => (m = (await admin.get('/admin/mailbox')).body.find((x) => x.to === to && re.test(x.subject + x.body)))); return m; };
const v27 = client(); const v27mail = `xm${Date.now()}@demo.vn`;
const reg27 = await v27.post('/auth/register', { email: v27mail, fullName: 'Người cần xác minh', password: 'HocTot#2026' });
ok(reg27.status === 201 && reg27.body.checkEmail && !(await v27.get('/auth/me')).body.user, 'đăng ký xong chưa đăng nhập, chờ xác minh email');
const l27u = await client().post('/auth/login', { email: v27mail, password: 'HocTot#2026' });
ok(l27u.status === 401 && /xác minh/.test(l27u.body.message), 'chưa xác minh email thì chưa đăng nhập được (trả lời như sai mật khẩu)', l27u.body);
const vm = await mailTo(v27mail, /verify-email\//);
const vtok = vm?.body.match(/verify-email\/([A-Za-z0-9_-]+)/)?.[1];
ok(!!vtok, 'đăng ký gửi email xác minh');
const vr27 = await v27.post(`/auth/verify-email/${vtok}`);
ok(vr27.status === 201 && vr27.body.signedIn && (await v27.get('/auth/me')).body.mfa.emailVerified === true, 'mở liên kết thì email được xác minh và đăng nhập luôn');
ok((await anon.post(`/auth/verify-email/${vtok}`)).status === 400, 'liên kết xác minh chỉ dùng một lần');

// d) Chiếm trước tài khoản bằng email nhân viên: đơn vị nhập Excel thì tài khoản chưa xác minh bị lấy lại cho chủ hộp thư
const victim = `nv${Date.now()}@abc.vn`;
const att = client();
ok((await att.post('/auth/register', { email: victim, fullName: 'Kẻ giả mạo', password: 'KeGia@123' })).status === 201, 'người lạ đăng ký trước bằng email nhân viên');
const courseIds27 = (await admin.get('/admin/courses')).body.slice(0, 1).map((x) => x.id);
const proj27 = await admin.post('/admin/projects', { orgName: 'Công ty ABC', name: 'Dự án bảo mật', contractNo: 'HD-27', seats: 5, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30 * 86400_000).toISOString(), courseIds: courseIds27 });
const wb27 = new ExcelJS.Workbook(); const ws27 = wb27.addWorksheet('x'); ws27.addRow(['Email', 'Họ tên']); ws27.addRow([victim, 'Nhân viên thật']);
const fd27 = new FormData(); fd27.append('file', new Blob([await wb27.xlsx.writeBuffer()]), 'nv.xlsx');
const imp27 = await admin.post(`/admin/projects/${proj27.body.id}/import`, undefined, { form: fd27 });
ok(imp27.body.added === 1, 'nhập Excel thêm nhân viên', imp27.body);
ok(!(await att.get('/auth/me')).body.user && (await client().post('/auth/login', { email: victim, password: 'KeGia@123' })).status === 401, 'kẻ đăng ký trước bị đăng xuất, mật khẩu của họ hết dùng được');
const sm = await mailTo(victim, /setup\//);
const stok = sm?.body.match(/setup\/([A-Za-z0-9_-]+)/)?.[1];
const real = client();
ok(!!stok && (await real.post(`/auth/setup/${stok}`, { password: 'ThatSu@123' })).status === 201 && (await real.get('/auth/me')).body.mfa.emailVerified, 'chủ hộp thư đặt mật khẩu qua email và nhận tài khoản (đã xác minh)');

// e) Quên mật khẩu, đổi mật khẩu
const f27 = await newLearner('Người quên mật khẩu');
const f27b = await login(f27.email, 'HocTot#2026');
ok((await anon.post('/auth/password/forgot', { email: f27.email })).status === 201 && (await anon.post('/auth/password/forgot', { email: `khong-co-${Date.now()}@x.vn` })).status === 201, 'quên mật khẩu trả lời như nhau dù email có hay không');
const rm = await mailTo(f27.email, /Đặt lại mật khẩu/);
const rtok = rm?.body.match(/setup\/([A-Za-z0-9_-]+)/)?.[1];
const f27c = client();
ok(!!rtok && (await f27c.post(`/auth/setup/${rtok}`, { password: 'MoiDat@123' })).status === 201, 'đặt mật khẩu mới qua liên kết trong email');
ok(!(await f27.get('/auth/me')).body.user && !(await f27b.get('/auth/me')).body.user && (await f27c.get('/auth/me')).body.user, 'đặt lại mật khẩu thì các thiết bị cũ bị đăng xuất');
ok((await anon.get(`/auth/setup/${rtok}`)).status === 400, 'liên kết đặt lại chỉ dùng một lần');
const f27d = await login(f27.email, 'MoiDat@123');
ok((await f27c.post('/auth/password/change', { current: 'sai-roi', password: 'DoiTiep@123' })).status === 400, 'đổi mật khẩu cần đúng mật khẩu hiện tại');
ok((await f27c.post('/auth/password/change', { current: 'MoiDat@123', password: 'DoiTiep@123' })).status === 201 && (await f27c.get('/auth/me')).body.user && !(await f27d.get('/auth/me')).body.user, 'đổi mật khẩu: giữ phiên hiện tại, đăng xuất thiết bị khác');
ok((await client().post('/auth/login', { email: f27.email, password: 'DoiTiep@123' })).status === 201, 'đăng nhập bằng mật khẩu mới');

// f) Hoàn tiền trước khi worker kịp cấp quyền: quyền học không được mở lại
const r27 = await newLearner('Người mua rồi hoàn');
const o27 = await r27.post('/orders', { courseSlug: 'ky-nang-thuyet-trinh', method: 'BANK_TRANSFER' });
const t27 = (await acc.get('/admin/orders?status=PENDING&method=BANK_TRANSFER')).body.find((x) => x.code === o27.body.code);
await payByTransfer(o27.body.code);
const rf27 = await acc.post(`/admin/orders/${t27.id}/refund`, { reason: 'Khách đổi ý' });
ok(rf27.status === 201, 'kế toán hoàn tiền ngay sau khi xác nhận', rf27.body);
await sleep(6000);
const od27 = (await r27.get(`/orders/${o27.body.code}`)).body;
ok(od27.status === 'REFUNDED' && od27.accessGranted === false, 'dù worker chạy trước hay sau hoàn tiền, đơn đã hoàn không còn quyền học', { status: od27.status, access: od27.accessGranted });

// g) Tệp nén độc: kích thước khai trong zip là giả, giải nén thật vượt hạn mức thì bị từ chối mà API không phình bộ nhớ
const bz = new JSZip(); bz.file('imsmanifest.xml', '<manifest/>'); bz.file('video.bin', Buffer.alloc(60 * 1024 * 1024));
const bomb = Buffer.from(await bz.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } }));
for (let i = 0; i < bomb.length - 4; i++) { const sg = bomb.readUInt32LE(i); if (sg === 0x04034b50) bomb.writeUInt32LE(1, i + 22); if (sg === 0x02014b50) bomb.writeUInt32LE(1, i + 24); }
const fdb = new FormData(); fdb.append('file', new Blob([bomb], { type: 'application/zip' }), 'bom.zip');
const bres = await gv.post(`/admin/lessons/${p12.body.id}/package`, undefined, { form: fdb });
ok(bres.status === 400 && /Tỉ lệ nén|lớn hơn|hỏng/.test(bres.body.message), 'gói zip khai sai kích thước bị từ chối', bres.body);
const fdc = new FormData(); fdc.append('file', new Blob([bomb], { type: 'application/zip' }), 'bom.imscc');
ok((await gv.post('/admin/courses/import-cc', undefined, { form: fdc })).status === 400, 'Common Cartridge zip độc bị từ chối');
const fdx = new FormData(); fdx.append('file', new Blob([bomb]), 'bom.xlsx');
ok((await gv.post(`/admin/courses/${sc.body.id}/bank/import`, undefined, { form: fdx })).status === 400, 'tệp Excel giả (zip độc) bị từ chối');
ok((await anon.get('/courses')).status === 200, 'API vẫn chạy sau các tệp độc');

{ // khối riêng để tên biến của mục 28 không trùng mục trước
console.log('28. Đợt 2: luồng tiền, hóa đơn, dữ liệu cá nhân, giới hạn yêu cầu, hàng đợi lỗi, chống dò mật khẩu');
// a) Một đơn chờ cho mỗi người mỗi khóa; trả cả đơn cũ đã hủy thì đơn đó được đánh dấu thu trùng
const d28 = await newLearner('Người bấm mua hai lần');
const b1 = await d28.post('/orders', { courseSlug: 'phan-tich-du-lieu-voi-sql', method: 'BANK_TRANSFER' });
const b2 = await d28.post('/orders', { courseSlug: 'phan-tich-du-lieu-voi-sql', method: 'BANK_TRANSFER' });
ok(b1.status === 201 && b2.body.code === b1.body.code && b2.body.reused, 'bấm mua chuyển khoản lần hai: dùng lại đơn đang chờ, không tạo đơn mới', [b1.body, b2.body]);
const v28 = await d28.post('/orders', { courseSlug: 'phan-tich-du-lieu-voi-sql', method: 'VNPAY' });
ok(v28.body.code !== b1.body.code && (await d28.get(`/orders/${b1.body.code}`)).body.status === 'CANCELLED', 'đổi sang VNPay: đơn chuyển khoản cũ bị hủy, chỉ còn một đơn chờ');
ok(new URLSearchParams(v28.body.payUrl.split('?')[1]).get('vnp_CreateDate')?.length === 14, 'URL thanh toán có vnp_CreateDate (lưu lại để tra cứu VNPay)');
await d28.post('/payments/vnpay/mock', { query: v28.body.payUrl.split('?')[1], result: 'success' });
ok(await waitFor(async () => (await d28.get(`/orders/${v28.body.code}`)).body.accessGranted), 'trả bằng VNPay: có quyền học');
await payByTransfer(b1.body.code); // khách vẫn chuyển khoản theo đơn cũ
const dup = await d28.get(`/orders/${b1.body.code}`);
ok(dup.body.status === 'PAID' && dup.body.duplicate === true, 'tiền về cho đơn đã hủy vẫn ghi nhận, đơn được đánh dấu thu trùng để hoàn', dup.body);
ok((await acc.get('/admin/orders?status=PAID')).body.find((x) => x.code === b1.body.code)?.duplicateOfCode === v28.body.code, 'kế toán thấy đơn thu trùng và đơn gốc');

// b) Mã giảm giá: mỗi người một lượt; IPN thành công đến sau khi đơn đã bị hủy vẫn ghi nhận
const e28 = await newLearner('Người săn mã');
const c1 = await e28.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY', couponCode: 'GIAM20' });
ok(c1.status === 201, 'dùng mã GIAM20 lần đầu', c1.body);
const c2 = await e28.post('/orders', { courseSlug: 'thiet-ke-giao-dien-voi-figma', method: 'VNPAY', couponCode: 'GIAM20' });
ok(c2.status === 400 && /hết số lượt/.test(c2.body.message), 'một người không giữ thêm lượt mã cho khóa khác', c2.body);
const c1q = c1.body.payUrl.split('?')[1];
await e28.post('/payments/vnpay/mock', { query: c1q, result: 'cancel' });
ok((await e28.get(`/orders/${c1.body.code}`)).body.status === 'CANCELLED', 'VNPay báo hủy: đơn hủy, trả lượt mã');
const late = await e28.post('/payments/vnpay/mock', { query: c1q, result: 'success' });
ok(late.body.ipn?.RspCode === '00' && (await e28.get(`/orders/${c1.body.code}`)).body.status === 'PAID', 'VNPay báo trừ tiền sau khi đơn đã hủy: vẫn ghi nhận, khách không mất tiền', late.body.ipn);
ok(await waitFor(async () => (await e28.get(`/orders/${c1.body.code}`)).body.accessGranted), 'và được mở khóa học');

// c) Chuyển khoản: không tự xác nhận đơn của mình, một mã giao dịch ngân hàng chỉ dùng một lần
const self28 = await acc.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'BANK_TRANSFER' });
const self28o = (await acc.get('/admin/orders?method=BANK_TRANSFER')).body.find((x) => x.code === self28.body.code);
ok((await acc.post(`/admin/orders/${self28o.id}/confirm-transfer`, { amountVnd: Number(self28o.totalVnd), bankRef: `FT${Date.now()}` })).status === 403, 'kế toán không tự xác nhận đơn của chính mình');
ok((await admin.post(`/admin/orders/${self28o.id}/confirm-transfer`, { amountVnd: Number(self28o.totalVnd), bankRef: bank7 })).status === 409, 'mã giao dịch ngân hàng đã dùng cho đơn khác bị từ chối');

// d) Hóa đơn: dòng chiết khấu, thuế suất, hủy khi hoàn tiền (đơn GIAM20 ở mục 4 đã hoàn ở mục 5)
const inv28 = (await acc.get('/admin/invoices')).body.find((i) => i.order.code === order.body.code);
ok(inv28?.status === 'CANCELLED' && inv28.cancelReason?.includes(order.body.code), 'hoàn tiền thì hóa đơn đã xuất được hủy', inv28);
ok(Number(inv28?.discountVnd) === 298000 && inv28.lines?.some((l) => l.kind === 'discount' && Number(l.amountVnd) === -298000) && inv28.vatRate === 'KCT', 'hóa đơn có dòng chiết khấu thương mại và thuế suất', inv28);
const invNos = (await acc.get('/admin/invoices')).body.map((i) => i.number).filter(Boolean);
ok(invNos.length > 0 && new Set(invNos).size === invNos.length, 'số hóa đơn không trùng');
const free28 = (await acc.get('/admin/orders?status=PAID')).body.find((x) => x.code === o4.body.code);
ok((await acc.post(`/admin/orders/${free28.id}/refund`, { reason: 'thử' })).status === 409, 'đơn 0 đồng (mã 100%) không bấm hoàn tiền được');

// e) Giảng viên không thấy doanh thu công ty
const gd = (await gv.get('/admin/dashboard')).body;
ok(gd.revenueVnd === null && gd.paidOrders === null && gd.lastReconciliation === null && gd.revenue30d.every((x) => x.revenueVnd === 0), 'trang tổng quan của giảng viên không có doanh thu, đơn hàng, đối soát', gd);
ok((await admin.get('/admin/dashboard')).body.revenueVnd !== null, 'quản trị vẫn thấy doanh thu');

// f) Giới hạn yêu cầu theo tài khoản: hai người chung một IP (mạng công ty) không chặn lẫn nhau
const shared = '10.200.0.7';
const pA = client(shared), pB = client(shared);
for (const [c, n] of [[pA, 'Chung mạng A'], [pB, 'Chung mạng B']]) {
  const em = `cm${Date.now()}${Math.floor(Math.random() * 1e4)}@demo.vn`;
  await c.post('/auth/register', { email: em, fullName: n, password: 'HocTot#2026' }); await verifyByMail(c, em);
  await c.post(`/courses/${SEC}/enroll-free`);
}
const hbLesson = (await pA.get(`/learn/${SEC}`)).body.sections.flatMap((x) => x.lessons).find((l) => l.kind === 'VIDEO');
const hb = (c) => c.post(`/learn/${SEC}/lessons/${hbLesson.id}/heartbeat`, { positionSec: 10 });
const hbA = []; for (let i = 0; i < 30; i++) hbA.push((await hb(pA)).status);
ok(hbA.every((x) => x === 201), '30 nhịp tiến độ một phút của người A đều nhận', hbA);
ok((await hb(pB)).status === 201, 'người B cùng IP vẫn gửi nhịp được (không chung hạn mức với A)');
ok((await hb(pA)).status === 429, 'người A vượt hạn mức của riêng mình thì bị chặn');

// g) Chống dò mật khẩu: khóa theo email 15 phút, cả với email không có tài khoản; mật khẩu phổ biến bị từ chối
const g28 = await newLearner('Người bị dò');
for (let i = 0; i < 10; i++) await client().post('/auth/login', { email: g28.email, password: `sai-${i}` });
const lock = await client().post('/auth/login', { email: g28.email, password: 'HocTot#2026' });
ok(lock.status === 429, 'sai 10 lần (từ 10 IP khác nhau) thì email bị khóa đăng nhập 15 phút, kể cả mật khẩu đúng', lock.body);
const ghost = `khong-co-${Date.now()}@demo.vn`;
for (let i = 0; i < 10; i++) await client().post('/auth/login', { email: ghost, password: `sai-${i}` });
ok((await client().post('/auth/login', { email: ghost, password: 'x' })).status === 429, 'email không có tài khoản cũng bị khóa như vậy (không lộ email nào tồn tại)');
const weak = await client().post('/auth/register', { email: `yeu${Date.now()}@demo.vn`, fullName: 'Mật khẩu yếu', password: '12345678' });
ok(weak.status === 400 && /phổ biến/.test(weak.body.message), 'mật khẩu phổ biến bị từ chối', weak.body);
const again = await client().post('/auth/register', { email: g28.email, fullName: 'Người khác', password: 'KhacHan#2026' });
ok(again.status === 201 && again.body.checkEmail, 'đăng ký bằng email đã có tài khoản: trả lời giống hệt đăng ký mới', again.body);
ok(!!(await mailTo(g28.email, /Có người đăng ký bằng email/)), 'chủ email nhận thư báo có người đăng ký bằng email của họ');

// h) Hàng đợi lỗi: việc lỗi hết số lần thử nằm ở hàng chờ lỗi, quản trị chạy lại được
const badId = crypto.randomUUID();
const dbUrl = process.env.DATABASE_URL.split('?')[0];
execFileSync('psql', [dbUrl, '-q', '-c', `INSERT INTO "OutboxEvent" (id, type, payload) VALUES ('${badId}', 'OrderPaid', '{"orderId":"${crypto.randomUUID()}"}')`]);
ok(await waitFor(async () => (await admin.get('/admin/system/queue')).body.events.some((e) => e.id === badId && e.deadAt), 60000), 'việc lỗi hết số lần thử vào hàng chờ lỗi, kèm lỗi gần nhất');
const qd = (await admin.get('/admin/dashboard')).body.queue;
ok(qd?.workerOk === true && qd.dead >= 1, 'trang tổng quan của quản trị báo worker đang chạy và có việc lỗi', qd);
ok((await acc.get('/admin/system/queue')).status === 403, 'kế toán không xem hàng đợi hệ thống');
ok((await admin.post(`/admin/system/queue/${badId}/replay`)).status === 201, 'quản trị chạy lại việc lỗi');
ok(await waitFor(async () => (await admin.get('/admin/system/queue')).body.events.find((e) => e.id === badId)?.attempts === 2, 30000), 'việc được phát lại (lần phát thứ hai)');

// i) Xóa dữ liệu cá nhân: xuất đủ bảng trước khi xóa; xóa thì chứng chỉ, nhật ký học tập, thư, bài làm đều hết
const exp28 = await u.get('/me/export', { raw: true });
const ej = JSON.parse(await exp28.text());
ok(['sessions', 'submissions', 'gradeAppeals', 'packageAttempts', 'xapiStatements', 'ltiAccounts', 'dataRequests', 'emailsSent', 'activity', 'attempts', 'certificates'].every((k) => Array.isArray(ej[k])) && ej.certificates.length > 0, 'tệp dữ liệu cá nhân có đủ các bảng', Object.keys(ej));
await u.post('/me/delete-request');
const dr28 = (await admin.get('/admin/data-requests')).body.find((r) => r.email === u.email && r.status === 'OPEN');
ok((await admin.post(`/admin/data-requests/${dr28.id}/complete`)).status === 201, 'quản trị xử lý yêu cầu xóa');
ok((await anon.get(`/certificates/${cert.code}`)).status === 404 && (await anon.get(`/badges/${cert.code}`)).status === 404, 'chứng chỉ và huy hiệu mang tên thật bị thu hồi');
ok((await admin.get(`/admin/mailbox?to=${encodeURIComponent(u.email)}`)).body.length === 0, 'thư gửi tới email cũ bị xóa khỏi hộp thư');
ok(!(await admin.get('/admin/data-requests')).body.some((r) => r.email === u.email), 'yêu cầu dữ liệu không còn ghi email thật');
ok(!(await admin.get('/admin/audit')).body.some((a) => a.actorEmail === u.email), 'nhật ký thao tác không còn email thật');

}

console.log('29. Đợt 4: giỏ hàng, combo, mã giảm giá, thanh toán lại, đối chiếu ngân hàng, báo cáo, thu hồi chứng chỉ, khóa ký, nhật ký');
{
const dbUrl29 = process.env.DATABASE_URL.split('?')[0];
const psql = (sql) => execFileSync('psql', [dbUrl29, '-qtA', '-c', sql]).toString().trim();
const price = async (slug) => Number((await anon.get(`/courses/${slug}`)).body.priceVnd);
const NEST = 'lap-trinh-nestjs-thuc-chien', DOCKER = 'docker-va-kubernetes-co-ban', SQL = 'phan-tich-du-lieu-voi-sql', AGILE = 'quan-tri-du-an-agile', FIGMA = 'thiet-ke-giao-dien-voi-figma';
const mockPay = async (c, payUrl, result = 'success') => c.post('/payments/vnpay/mock', { query: payUrl.split('?')[1], result });

// a) Combo công khai
const bl = await anon.get('/bundles');
const combo = bl.body.find((b) => b.slug === 'combo-lap-trinh-backend');
ok(combo && combo.courses.length === 2 && Number(combo.listTotalVnd) === (await price(NEST)) + (await price(DOCKER)) && Number(combo.priceVnd) < Number(combo.listTotalVnd), 'danh sách combo: giá combo thấp hơn tổng mua lẻ', combo);
ok((await anon.get(`/courses/${NEST}`)).body.bundles?.some((b) => b.slug === combo.slug), 'trang khóa học cho biết khóa nằm trong combo nào');
ok((await anon.get(`/courses/${NEST}/viewer`)).body.loggedIn === false, 'phần theo người xem trả riêng (trang khóa học dựng sẵn)');

// b) Giỏ hàng nhiều khóa, mã giảm số tiền cố định, một đơn
const g = await newLearner('Người mua giỏ');
ok((await g.post('/cart/items', { courseSlug: SQL })).status === 201 && (await g.post('/cart/items', { courseSlug: FIGMA })).body.count === 2, 'thêm 2 khóa vào giỏ');
ok((await g.post('/cart/items', { courseSlug: 'nhap-mon-an-toan-thong-tin' })).status === 400, 'khóa miễn phí không vào giỏ');
const cart = await g.get('/cart');
const sum2 = (await price(SQL)) + (await price(FIGMA));
ok(cart.body.items.length === 2 && Number(cart.body.totalVnd) === sum2, 'giỏ tính đúng tổng', cart.body);
ok((await g.get(`/courses/${SQL}/viewer`)).body.inCart === true, 'trang khóa học biết khóa đã trong giỏ');
const cq = await g.post('/cart/quote', { couponCode: 'BOT100K' });
ok(Number(cq.body.discountVnd) === 100000 && Number(cq.body.totalVnd) === sum2 - 100000 && cq.body.items.reduce((a, i) => a + Number(i.discountVnd), 0) === 100000, 'mã giảm 100.000 đ chia cho các dòng, tổng khớp', cq.body);
const go = await g.post('/orders', { courseSlugs: [SQL, FIGMA], method: 'VNPAY', couponCode: 'BOT100K' });
ok(go.status === 201 && go.body.payUrl, 'tạo một đơn cho cả giỏ', go.body);
ok((await g.get('/cart')).body.items.length === 0, 'khóa đã vào đơn thì ra khỏi giỏ');
await mockPay(g, go.body.payUrl);
const gOrder = await g.get(`/orders/${go.body.code}`);
ok(gOrder.body.status === 'PAID' && gOrder.body.items.length === 2 && gOrder.body.items.reduce((a, i) => a + Number(i.netVnd), 0) === Number(gOrder.body.totalVnd), 'đơn nhiều khóa: tổng tiền từng dòng bằng tổng đơn', gOrder.body);
ok(await waitFor(async () => (await g.get(`/orders/${go.body.code}`)).body.accessGranted), 'trả xong thì mở cả hai khóa');
ok((await g.post('/cart/items', { courseSlug: SQL })).status === 409, 'khóa đã có quyền học không thêm vào giỏ được');
ok((await anon.post('/orders/quote', { courseSlug: SQL, bundleSlug: combo.slug })).status === 400, 'mỗi đơn chỉ một kiểu: khóa lẻ hoặc combo');

// c) Combo kèm mã phần trăm; đã có một khóa trong combo thì không mua combo được
const k = await newLearner('Người mua combo');
const kq = await k.post('/orders/quote', { bundleSlug: combo.slug, couponCode: 'GIAM20' });
ok(Number(kq.body.subtotalVnd) === Number(combo.priceVnd) && Number(kq.body.totalVnd) === Number(combo.priceVnd) * 0.8 && kq.body.items.length === 2, 'báo giá combo, mã 20% tính trên giá combo', kq.body);
const ko = await k.post('/orders', { bundleSlug: combo.slug, method: 'VNPAY', couponCode: 'GIAM20' });
await mockPay(k, ko.body.payUrl);
const kOrder = (await k.get(`/orders/${ko.body.code}`)).body;
ok(kOrder.bundle?.slug === combo.slug && kOrder.items.every((i) => Number(i.priceVnd) < Number(i.listPriceVnd)), 'đơn combo: giá combo chia cho từng khóa theo giá niêm yết', kOrder.items);
ok(await waitFor(async () => (await k.get(`/orders/${ko.body.code}`)).body.accessGranted), 'combo trả xong mở mọi khóa trong combo');
const k2 = await newLearner('Đã có một khóa');
const k2o = await k2.post('/orders', { courseSlug: NEST, method: 'VNPAY' });
await mockPay(k2, k2o.body.payUrl);
await waitFor(async () => (await k2.get(`/orders/${k2o.body.code}`)).body.accessGranted);
const k2b = await k2.post('/orders', { bundleSlug: combo.slug, method: 'VNPAY' });
ok(k2b.status === 409 && /đã có quyền học/.test(k2b.body.message), 'đã có một khóa trong combo thì không mua combo', k2b.body);

// d) Quản lý mã giảm giá
ok((await gv.get('/admin/coupons')).status === 403, 'giảng viên không xem mã giảm giá');
ok((await acc.post('/admin/coupons', { code: 'HAIKIEU', percentOff: 10, amountOffVnd: 50000 })).status === 400, 'mã chỉ có một kiểu giảm');
const cc = await acc.post('/admin/coupons', { code: 'SQL50', percentOff: 50, courseSlugs: [SQL], maxPerUser: 1, note: 'Thử mã theo khóa' });
ok(cc.status === 201, 'kế toán tạo mã giảm 50% chỉ cho khóa SQL', cc.body);
ok((await acc.post('/admin/coupons', { code: 'SQL50', percentOff: 5 })).status === 409, 'mã trùng bị từ chối');
const cqa = await anon.post('/orders/quote', { courseSlug: AGILE, couponCode: 'SQL50' });
ok(cqa.status === 400 && /không áp dụng/.test(cqa.body.message), 'mã theo khóa không dùng cho khóa khác', cqa.body);
ok(Number((await anon.post('/orders/quote', { courseSlug: SQL, couponCode: 'sql50' })).body.discountVnd) === (await price(SQL)) / 2, 'mã đúng khóa giảm 50% (gõ chữ thường vẫn nhận)');
ok((await anon.post('/orders/quote', { courseSlug: AGILE, couponCode: 'BOT100K' })).status === 201, 'mã có đơn tối thiểu dùng được khi đủ');
const listC = (await acc.get('/admin/coupons')).body;
const sql50 = listC.find((c) => c.code === 'SQL50');
ok(sql50?.courses?.[0]?.slug === SQL && sql50.state === 'on' && listC.find((c) => c.code === 'GIAM20')?.paidOrders >= 1, 'danh sách mã: khóa áp dụng, trạng thái, số đơn đã dùng', sql50);
await acc.patch(`/admin/coupons/${sql50.id}`, { active: false });
ok((await anon.post('/orders/quote', { courseSlug: SQL, couponCode: 'SQL50' })).status === 400, 'tắt mã thì không dùng được nữa');
await acc.patch(`/admin/coupons/${sql50.id}`, { active: true, startsAt: new Date(Date.now() + 86400_000).toISOString() });
ok((await anon.post('/orders/quote', { courseSlug: SQL, couponCode: 'SQL50' })).status === 400 && (await acc.get('/admin/coupons')).body.find((c) => c.code === 'SQL50').state === 'scheduled', 'mã chưa tới ngày bắt đầu thì chưa dùng được');

// e) Thanh toán lại
const r29 = await newLearner('Thanh toán lại');
const ro = await r29.post('/orders', { courseSlug: AGILE, method: 'VNPAY', couponCode: 'BOT100K' });
await mockPay(r29, ro.body.payUrl, 'cancel');
const rc = (await r29.get(`/orders/${ro.body.code}`)).body;
ok(rc.status === 'CANCELLED' && rc.retriable, 'đơn VNPay bị hủy: có nút thanh toán lại', rc);
const rr = await r29.post(`/orders/${ro.body.code}/repay`);
ok(rr.status === 201 && rr.body.code !== ro.body.code && rr.body.payUrl && rr.body.couponDropped === false, 'thanh toán lại tạo đơn mới cùng khóa, giữ mã ưu đãi còn dùng được', rr.body);
const rn = (await r29.get(`/orders/${rr.body.code}`)).body;
ok(rn.retryOfCode === ro.body.code && Number(rn.discountVnd) === 100000, 'đơn mới ghi là thanh toán lại của đơn cũ', rn);
await mockPay(r29, rr.body.payUrl);
ok(await waitFor(async () => (await r29.get(`/orders/${rr.body.code}`)).body.accessGranted), 'trả đơn mới thì vào học được');
ok((await r29.post(`/orders/${rr.body.code}/repay`)).status === 409, 'đơn đã trả không thanh toán lại');
ok((await g.post(`/orders/${ro.body.code}/repay`)).status === 404, 'không thanh toán lại đơn của người khác');

// f) Đối chiếu chuyển khoản tự động qua webhook SePay
const KEY = process.env.BANK_WEBHOOK_KEY;
const hook = (body, key = KEY) => fetch(API + '/payments/bank/sepay', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Apikey ${key}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const acct = process.env.BANK_ACCOUNT_NO;
const b29 = await newLearner('Chuyển khoản tự động');
const bo = await b29.post('/orders', { courseSlug: FIGMA, method: 'BANK_TRANSFER' });
const bAmt = Number((await b29.get(`/orders/${bo.body.code}`)).body.totalVnd);
ok((await hook({ id: 1 }, 'sai-khoa')).status === 401, 'webhook sai khóa bị từ chối');
const tx1 = { id: 900001 + Math.floor(Math.random() * 1e5), gateway: 'Vietcombank', transactionDate: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' '), accountNumber: acct, code: null, content: `IBFT ${bo.body.code.toLowerCase()} chuyen tien hoc`, transferType: 'in', transferAmount: bAmt, referenceCode: `FT${Date.now()}` };
const h1 = await hook(tx1);
ok(h1.status === 200 && h1.body.status === 'MATCHED', 'tiền về có mã đơn và đúng số tiền: tự ghi nhận', h1.body);
ok(await waitFor(async () => (await b29.get(`/orders/${bo.body.code}`)).body.accessGranted), 'khách được mở khóa học không cần kế toán');
ok((await hook(tx1)).body.duplicate === true, 'ngân hàng báo lại cùng giao dịch: không xử lý hai lần');
const bo2 = await (await newLearner('Chuyển thiếu tiền')).post('/orders', { courseSlug: AGILE, method: 'BANK_TRANSFER' });
const tx2 = { ...tx1, id: tx1.id + 1, content: `${bo2.body.code}`, transferAmount: 1000, referenceCode: `FT${Date.now()}2` };
ok((await hook(tx2)).body.status === 'UNMATCHED', 'sai số tiền: chưa khớp, để kế toán xử lý');
ok((await hook({ ...tx1, id: tx1.id + 2, transferType: 'out', referenceCode: 'OUT1' })).body.status === 'IGNORED', 'tiền ra: bỏ qua');
ok((await hook({ ...tx1, id: tx1.id + 3, accountNumber: '999999', referenceCode: 'X3' })).body.status === 'IGNORED', 'tài khoản khác: bỏ qua');
const bt = (await acc.get('/admin/bank-transactions?status=UNMATCHED')).body.find((t) => t.providerTxnId === String(tx2.id));
ok(bt && /khác số tiền đơn/.test(bt.note), 'kế toán thấy khoản chưa khớp và lý do', bt);
const bo3u = await newLearner('Gắn tay');
const bo3 = await bo3u.post('/orders', { courseSlug: SQL, method: 'BANK_TRANSFER' });
const bt3amt = Number((await bo3u.get(`/orders/${bo3.body.code}`)).body.totalVnd);
await hook({ ...tx1, id: tx1.id + 4, content: 'chuyen tien hoc phi', transferAmount: bt3amt, referenceCode: `FT${Date.now()}4` });
const bt3 = (await acc.get('/admin/bank-transactions?status=UNMATCHED')).body.find((t) => t.providerTxnId === String(tx1.id + 4));
ok(bt3 && /không có mã đơn/.test(bt3.note), 'nội dung thiếu mã đơn: chưa khớp');
ok((await acc.post(`/admin/bank-transactions/${bt3.id}/match`, { orderCode: bo3.body.code })).body.status === 'AWAITING_APPROVAL', 'kế toán gắn tay vào đơn: chờ người thứ hai duyệt');
const o3 = (await acc.get(`/admin/orders?q=${bo3.body.code}`)).body[0];
ok((await acc.post(`/admin/orders/${o3.id}/approve-transfer`)).status === 403 && (await admin.post(`/admin/orders/${o3.id}/approve-transfer`)).status === 201, 'người gắn không tự duyệt; quản trị duyệt');
ok(await waitFor(async () => (await bo3u.get(`/orders/${bo3.body.code}`)).body.accessGranted), 'duyệt xong thì mở khóa học');
const rec = (await acc.post('/admin/reconciliation', { date: vnToday() })).body;
ok(rec.details.some((d) => /chưa khớp đơn/.test(d.issue)), 'đối soát trong ngày nêu khoản tiền về chưa khớp đơn', rec.details.map((d) => d.issue));

// Kế toán soạn mã giảm giá, combo: có danh sách khóa đang bán lẻ (không cần quyền xem khóa của giảng viên)
const sell = await acc.get('/admin/sellable-courses');
ok(sell.status === 200 && sell.body.length >= 4 && sell.body.every((c) => c.accessMode === 'PAID'), 'kế toán lấy được danh sách khóa bán lẻ cho trang mã giảm giá, combo', sell.status);

// g) Báo cáo doanh thu
const rv = (await acc.get(`/admin/reports/revenue?from=${vnToday()}&to=${vnToday()}`)).body;
ok(rv.rows.length === 1 && Number(rv.total.grossVnd) > 0 && Number(rv.total.netVnd) === Number(rv.total.grossVnd) - Number(rv.total.refundsVnd), 'báo cáo theo ngày: tiền vào, hoàn, thực thu', rv.total);
const rcs = (await acc.get(`/admin/reports/courses?from=${vnToday()}&to=${vnToday()}`)).body.rows;
const rSql = rcs.find((r) => r.slug === SQL);
ok(rSql && rSql.sold >= 2 && Number(rSql.netVnd) > 0 && rSql.learners >= rSql.completed, 'báo cáo theo khóa: lượt bán, thực thu, học viên, hoàn thành', rSql);
ok(rcs.reduce((a, r) => a + Number(r.netVnd), 0) === Number(rv.total.netVnd), 'tổng theo khóa bằng tổng theo ngày (giá combo và mã giảm đã chia về từng khóa)', [rcs.reduce((a, r) => a + Number(r.netVnd), 0), rv.total.netVnd]);
const xr = await acc.get(`/admin/reports/export.xlsx?from=${vnToday()}&to=${vnToday()}`, { raw: true });
ok(xr.status === 200 && xr.headers.get('content-type').includes('spreadsheetml'), 'tải báo cáo Excel');
ok((await gv.get('/admin/reports/revenue')).status === 403, 'giảng viên không xem báo cáo doanh thu');

// h) Hoàn tiền thu hồi chứng chỉ và huy hiệu
const certCode = `TEST${Date.now().toString(36).toUpperCase()}`;
const gUser = psql(`SELECT "userId" FROM "Order" WHERE code = '${go.body.code}'`);
const sqlId = psql(`SELECT id FROM "Course" WHERE slug = '${SQL}'`);
psql(`INSERT INTO "Certificate" (id, code, "userId", "courseId", snapshot) VALUES ('${crypto.randomUUID()}', '${certCode}', '${gUser}', '${sqlId}', '{"learnerName":"Người mua giỏ","courseTitle":"SQL","courseSlug":"${SQL}","instructor":"X","hours":1}')`);
const jwt29 = await (await anon.get(`/badges/${certCode}/jwt`, { raw: true })).text();
ok((await anon.post('/badges/verify', { credential: jwt29 })).body.valid === true, 'kiểm tra huy hiệu đã ký: hợp lệ');
const gOid = (await acc.get(`/admin/orders?q=${go.body.code}`)).body[0].id;
ok((await acc.post(`/admin/orders/${gOid}/refund`, { reason: 'Khách đổi ý' })).status === 201, 'hoàn tiền đơn nhiều khóa');
ok(await waitFor(async () => !!(await anon.get(`/certificates/${certCode}`)).body.revokedAt), 'chứng chỉ của khóa trong đơn bị thu hồi');
ok((await anon.get(`/badges/${certCode}`)).status === 410 && (await anon.get(`/badges/${certCode}/verify`)).body.revoked === true, 'huy hiệu báo đã thu hồi');
ok((await anon.post('/badges/verify', { credential: jwt29 })).body.valid === false, 'tệp huy hiệu đã tải trước đó không còn hợp lệ');
ok((await anon.post('/badges/verify', { credential: jwt29.slice(0, -4) + 'abcd' })).body.valid === false, 'huy hiệu bị sửa chữ ký: không hợp lệ');
const rvAfter = (await acc.get(`/admin/reports/revenue?from=${vnToday()}&to=${vnToday()}`)).body.total;
ok(Number(rvAfter.refundsVnd) >= Number(gOrder.body.totalVnd) && Number(rvAfter.grossVnd) === Number(rv.total.grossVnd), 'hoàn tiền ghi vào ngày hoàn, tiền vào của ngày trả không đổi', [rv.total, rvAfter]);

// i) Phân trang danh sách quản trị
const pg = await acc.get('/admin/orders?pageSize=2', { raw: true });
const pgRows = await pg.json();
ok(pgRows.length === 2 && Number(pg.headers.get('x-total-count')) > 2, 'danh sách đơn có phân trang và tổng số dòng', pg.headers.get('x-total-count'));
const p2 = await (await acc.get('/admin/orders?pageSize=2&page=2', { raw: true })).json();
ok(p2.length === 2 && p2[0].id !== pgRows[0].id, 'trang 2 khác trang 1');
ok((await acc.get(`/admin/orders?q=${g.email}`)).body.every((o) => o.user.email === g.email), 'tìm đơn theo email khách');

// j) Khóa ký riêng cho LTI và huy hiệu; thay khóa
const kL = (await anon.get('/lti/jwks')).body.keys.map((x) => x.kid), kB = (await anon.get('/badges/jwks')).body.keys.map((x) => x.kid);
const activeB = psql(`SELECT kid FROM "ToolKey" WHERE purpose = 'badge' AND "retiredAt" IS NULL`);
ok(activeB && kB.includes(activeB) && !kL.includes(activeB), 'LTI và huy hiệu dùng hai khóa riêng', [kL, kB]);
const cert2 = (await anon.get('/me/certificates')).status; // không đăng nhập: 401
const hCode = psql(`SELECT code FROM "Certificate" WHERE "revokedAt" IS NULL LIMIT 1`);
const oldJwt = await (await anon.get(`/badges/${hCode}/jwt`, { raw: true })).text();
ok((await gv.post('/admin/keys/badge/rotate')).status === 403, 'chỉ quản trị thay khóa');
const rot = await admin.post('/admin/keys/badge/rotate');
ok(rot.status === 201 && rot.body.kid !== activeB, 'quản trị thay khóa ký huy hiệu', rot.body);
const kB2 = (await anon.get('/badges/jwks')).body.keys.map((x) => x.kid);
ok(kB2.includes(rot.body.kid) && kB2.includes(activeB), 'JWKS công bố khóa mới và khóa cũ', kB2);
ok(cert2 === 401 && (await anon.post('/badges/verify', { credential: oldJwt })).body.valid === true, 'huy hiệu ký bằng khóa cũ vẫn kiểm tra được sau khi thay khóa');

// k) Nhật ký kiểm toán chỉ ghi thêm; có đăng nhập, xuất báo cáo
let blocked = 0;
for (const sql of ['UPDATE "AuditLog" SET action = \'x\'', 'DELETE FROM "AuditLog"']) { try { psql(sql); } catch { blocked++; } }
ok(blocked === 2, 'cơ sở dữ liệu chặn sửa và xóa nhật ký thao tác');
const au = (await admin.get('/admin/audit?pageSize=200')).body;
ok(au.some((a) => a.action === 'auth.login' && a.actorEmail === 'ketoan@demo.vn') && au.some((a) => a.action === 'report.export') && au.some((a) => a.action === 'order.transfer_auto'), 'nhật ký có đăng nhập, xuất báo cáo, ghi nhận chuyển khoản tự động');

// l) Dự án: không gộp đơn vị theo tên; suất tính cả người đã gỡ; Excel không ghi danh nhân viên
const today29 = new Date().toISOString(), later = new Date(Date.now() + 30 * 86400_000).toISOString();
const nestId = psql(`SELECT id FROM "Course" WHERE slug = '${NEST}'`);
const dupOrg = await admin.post('/admin/projects', { orgName: 'công ty cổ phần abc', name: 'Trùng tên', contractNo: 'HD-29', seats: 1, startsAt: today29, endsAt: later, courseIds: [nestId] });
ok(dupOrg.status === 409, 'tên đơn vị trùng đơn vị có sẵn: phải chọn đơn vị có sẵn', dupOrg.body);
const abcOrg = (await admin.get('/admin/organizations')).body.find((o) => o.name === 'Công ty Cổ phần ABC');
const p29 = await admin.post('/admin/projects', { orgId: abcOrg.id, name: 'Một suất', contractNo: 'HD-29', seats: 1, startsAt: today29, endsAt: later, courseIds: [nestId] });
ok(p29.status === 201, 'tạo dự án cho đơn vị có sẵn');
const codes29 = (await admin.post(`/admin/projects/${p29.body.id}/codes`, { count: 2 })).body.codes;
const s1 = await newLearner('Suất một'), s2 = await newLearner('Suất hai');
ok((await s1.post('/activate', { code: codes29[0] })).status === 201, 'người thứ nhất dùng suất');
const mem = (await admin.get(`/admin/projects/${p29.body.id}`)).body.members.find((m) => m.email === s1.email);
await admin.post(`/admin/projects/${p29.body.id}/members/${mem.id}/remove`);
const s2r = await s2.post('/activate', { code: codes29[1] });
ok(s2r.status === 409 && /hết suất/i.test(s2r.body.message), 'gỡ người không trả lại suất: người thứ hai không vào được', s2r.body);
ok((await admin.get(`/admin/projects/${p29.body.id}`)).body.used === 1, 'số suất đã dùng tính cả người đã gỡ');

// m) Hủy statement của người khác bị chặn
const lc1 = (await admin.post('/admin/lrs/clients', { name: 'Công cụ một', canRead: true, canWrite: true })).body;
const lc2 = (await admin.post('/admin/lrs/clients', { name: 'Công cụ hai', canRead: true, canWrite: true })).body;
const bA = (c) => 'Basic ' + Buffer.from(`${c.key}:${c.secret}`).toString('base64');
const xr2 = async (c, body) => { const r = await fetch(API + '/xapi/statements', { method: 'POST', headers: { authorization: bA(c), 'x-experience-api-version': '1.0.3', 'content-type': 'application/json' }, body: JSON.stringify(body) }); return r.status; };
const sid29 = crypto.randomUUID();
await xr2(lc1, { id: sid29, actor: { mbox: 'mailto:a@doitac.vn' }, verb: { id: 'http://adlnet.gov/expapi/verbs/experienced' }, object: { id: 'https://doitac.vn/x' } });
const voidS = { actor: { mbox: 'mailto:a@doitac.vn' }, verb: { id: 'http://adlnet.gov/expapi/verbs/voided' }, object: { objectType: 'StatementRef', id: sid29 } };
ok((await xr2(lc2, voidS)) === 403 && (await xr2(lc1, voidS)) === 200, 'khóa LRS chỉ hủy được statement chính nó ghi');

// n) ffmpeg chỉ đọc tệp video, lỗi không lộ đường dẫn máy chủ
const evil = new FormData(); evil.append('file', new Blob([Buffer.from('#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n')]), 'danh-sach.mp4');
const ev = await gv.post('/admin/media', undefined, { form: evil });
ok(ev.status === 400 && !/\/tmp|\/var|\/app/.test(JSON.stringify(ev.body)), 'danh sách phát trỏ ra mạng bị từ chối, lỗi không lộ đường dẫn', ev.body);

const d29 = (await admin.get('/admin/dashboard')).body;
ok(typeof d29.unmatchedBank === 'number' && d29.unmatchedBank >= 1 && typeof d29.duplicatePaid === 'number', 'trang tổng quan báo khoản tiền về chưa khớp', d29);
}

console.log('30. Thư viện số DSpace: tìm, gắn vào bài, xuất bản, học viên mở trên thư viện, cập nhật quyền tải');
{
  // DSpace 7+ giả lập (REST API) ở cổng 4970: LIBRARY_DSPACE_URL=http://127.0.0.1:4970/server
  const DS = 'http://127.0.0.1:4970/server';
  const U = { open: '11111111-1111-4111-8111-111111111111', mixed: '22222222-2222-4222-8222-222222222222', print: '33333333-3333-4333-8333-333333333333', priv: '44444444-4444-4444-8444-444444444444', wd: '55555555-5555-4555-8555-555555555555' };
  const F = { open: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pub: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', closed: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
  const md = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value) => ({ value }))]));
  const items = {
    [U.open]: { uuid: U.open, handle: '123456789/10', name: 'Giáo trình Cơ sở dữ liệu', metadata: md({ 'dc.contributor.author': ['Nguyễn Văn An', 'Trần Thị Bình'], 'dc.date.issued': '2024', 'dc.type': 'Giáo trình', 'dc.description.abstract': 'Mô hình quan hệ và SQL.', 'dc.subject': ['SQL'] }), files: [{ uuid: F.open, name: 'giao-trinh.pdf', sizeBytes: 2048, open: true }] },
    [U.mixed]: { uuid: U.mixed, handle: '123456789/11', name: 'Luận văn: Học máy dự báo phụ tải', metadata: md({ 'dc.contributor.author': 'Phạm Quốc Dũng', 'dc.date.issued': '2023-06', 'dc.type': 'Luận văn' }), files: [{ uuid: F.pub, name: 'tom-tat.pdf', sizeBytes: 1024, open: true }, { uuid: F.closed, name: 'toan-van.pdf', sizeBytes: 4096, open: false }] },
    [U.print]: { uuid: U.print, handle: '123456789/12', name: 'Tạp chí Giáo dục số 12 (bản in)', metadata: md({ 'dc.date.issued': '2022' }), files: [] },
    [U.wd]: { uuid: U.wd, handle: '123456789/14', name: 'Tài liệu đã rút', withdrawn: true, metadata: md({}), files: [] },
  };
  const hits = { search: [] };
  const ds = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/server/api') return send(200, { dspaceName: 'Thư viện số Trường Mẫu', dspaceVersion: 'DSpace 8.1', dspaceUI: 'http://thuvien.test', dspaceServer: 'http://thuvien.test/server' });
    if (u.pathname === '/server/api/discover/search/objects') {
      hits.search.push(u.searchParams.get('query'));
      const q = (u.searchParams.get('query') ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
      const list = Object.values(items).filter((x) => !x.withdrawn && (!q || x.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').includes(q.replace(/\\/g, ''))));
      return send(200, { _embedded: { searchResult: { page: { totalElements: list.length }, _embedded: { objects: list.map((x) => ({ _embedded: { indexableObject: { uuid: x.uuid, handle: x.handle, name: x.name, metadata: x.metadata } } })) } } } });
    }
    const m = /^\/server\/api\/core\/items\/([0-9a-f-]+)$/.exec(u.pathname);
    if (m) {
      if (m[1] === U.priv) return send(401, { message: 'Authentication is required' });
      const x = items[m[1]];
      if (!x) return send(404, { message: 'not found' });
      const bundle = (name, bss) => ({ name, _embedded: { bitstreams: { _embedded: { bitstreams: bss } } } });
      const bss = x.files.map((f) => ({ uuid: f.uuid, name: f.name, sizeBytes: f.sizeBytes, _links: { self: { href: `http://thuvien.test/server/api/core/bitstreams/${f.uuid}` } } }));
      return send(200, { uuid: x.uuid, handle: x.handle, name: x.name, withdrawn: !!x.withdrawn, metadata: x.metadata, _embedded: { bundles: { _embedded: { bundles: [bundle('THUMBNAIL', [{ uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 't.jpg' }]), bundle('ORIGINAL', bss)] } } } });
    }
    if (u.pathname === '/server/api/authz/authorizations/search/object') {
      const id = (u.searchParams.get('uri') ?? '').split('/').pop();
      const f = Object.values(items).flatMap((x) => x.files).find((y) => y.uuid === id);
      return send(200, { page: { totalElements: f?.open && u.searchParams.get('feature') === 'canDownload' ? 1 : 0 } });
    }
    send(404, {});
  });
  await new Promise((r) => ds.listen(4970, '127.0.0.1', r));
  try {
    const st = (await gv.get('/admin/library/status')).body;
    ok(st.enabled && st.mode === 'rest' && st.ok && st.name === 'Thư viện số Trường Mẫu' && st.version === 'DSpace 8.1' && st.ui === 'http://thuvien.test', 'đọc được thư viện DSpace: tên, phiên bản, địa chỉ giao diện', st);
    if (!st.enabled) console.log('    (đặt LIBRARY_DSPACE_URL=http://127.0.0.1:4970/server cho API và worker như CI)');
    const lr = await newLearner('Đọc thư viện');
    ok((await lr.get('/admin/library/search?q=sql')).status === 403, 'học viên không tra cứu thư viện qua back-office được');
    const s1 = (await gv.get('/admin/library/search?q=' + encodeURIComponent('co so du lieu'))).body;
    ok(s1.total === 1 && s1.items[0].itemId === U.open && s1.items[0].year === '2024' && s1.items[0].itemUrl === 'http://thuvien.test/handle/123456789/10', 'giảng viên tìm thấy tài liệu, có năm, liên kết trang tài liệu', s1);
    const s2 = await gv.get('/admin/library/search?q=' + encodeURIComponent('c++ (cơ: "x")'));
    ok(s2.status === 200 && hits.search.at(-1) === 'c\\+\\+ \\(cơ\\: \\"x\\"\\)', 'ký tự đặc biệt của Solr được thoát trước khi gửi thư viện', hits.search.at(-1));
    const dm = (await gv.get(`/admin/library/item?id=${U.mixed}`)).body;
    ok(dm.access === 'OPEN' && dm.files.length === 2 && dm.files.find((f) => f.id === F.closed).open === false && dm.files.find((f) => f.id === F.pub).open === true, 'đọc quyền tải từng tệp theo thư viện (bỏ qua ảnh thu nhỏ)', dm);
    ok(dm.files.find((f) => f.id === F.pub).url === `http://thuvien.test/server/api/core/bitstreams/${F.pub}/content` && dm.files.find((f) => f.id === F.closed).url === `http://thuvien.test/bitstreams/${F.closed}/download`, 'tệp mở đọc thẳng, tệp hạn chế qua trang đăng nhập thư viện');
    ok((await gv.get(`/admin/library/item?id=${U.print}`)).body.access === 'METADATA_ONLY', 'tài liệu không có tệp: chỉ có thông tin');

    // Khóa mới, một bài đọc
    const c = (await gv.post('/admin/courses', { title: 'Đọc thêm từ thư viện số' })).body;
    const sec = (await gv.get(`/admin/courses/${c.id}`)).body.sections[0].id;
    const les = (await gv.post(`/admin/sections/${sec}/lessons`, { title: 'Mô hình quan hệ', kind: 'TEXT' })).body;
    await gv.patch(`/admin/lessons/${les.id}`, { body: 'Đọc tài liệu thư viện bên dưới.', durationSec: 300 });
    await gv.patch(`/admin/courses/${c.id}`, { accessMode: 'FREE', summary: 'Khóa có tài liệu thư viện', category: 'Lập trình' });
    ok((await acc.post(`/admin/lessons/${les.id}/library`, { itemId: U.open })).status === 403, 'kế toán không gắn tài liệu được');
    ok((await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.open, title: 'Tên giả', access: 'OPEN' })).status === 400, 'không nhận thông tin mô tả do trình duyệt gửi');
    const a1 = await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.open, note: 'Đọc chương 3', required: true });
    ok(a1.status === 201 && a1.body.title === 'Giáo trình Cơ sở dữ liệu' && a1.body.access === 'OPEN' && a1.body.authors.length === 2, 'gắn tài liệu: máy chủ đọc lại thông tin từ thư viện', a1.body);
    ok((await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.open })).status === 400, 'gắn trùng bị từ chối');
    ok((await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.priv })).status === 404, 'tài liệu không công khai trên thư viện không gắn được');
    ok((await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.wd })).status === 400, 'tài liệu đã bị thư viện rút lại không gắn được');
    ok((await gv.post(`/admin/lessons/${les.id}/library`, { itemId: '../../etc' })).status === 404, 'mã tài liệu không phải UUID bị từ chối');
    const a2 = (await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.mixed })).body;
    const a3 = (await gv.post(`/admin/lessons/${les.id}/library`, { itemId: U.print })).body;
    ok((await gv.patch(`/admin/library-refs/${a2.id}`, { note: 'Tham khảo phần tóm tắt' })).status === 200, 'sửa ghi chú');
    await gv.post(`/admin/library-refs/${a3.id}/move`, { dir: 'up' });
    const dr = (await gv.get(`/admin/courses/${c.id}`)).body.sections[0].lessons[0].libraryRefs;
    ok(dr.map((x) => x.id).join() === [a1.body.id, a3.id, a2.id].join() && dr[2].note === 'Tham khảo phần tóm tắt', 'bản nháp có 3 tài liệu đúng thứ tự', dr.map((x) => x.title));
    ok((await gv.post(`/admin/courses/${c.id}/publish`)).body.version === 1, 'xuất bản khóa có tài liệu thư viện');
    ok((await anon.get(`/courses/${c.slug}`)).body.sections[0].lessons[0].libraryCount === 3, 'trang bán khóa đếm số tài liệu thư viện');

    ok((await lr.get(`/learn/${c.slug}/library`)).status === 403, 'chưa ghi danh thì không xem danh mục tài liệu');
    await lr.post(`/courses/${c.slug}/enroll-free`);
    const view = (await lr.get(`/learn/${c.slug}/lessons/${les.id}`)).body;
    const lib = view.library ?? [];
    ok(lib.length === 3 && lib[0].required && lib[0].note === 'Đọc chương 3' && lib[1].access === 'METADATA_ONLY' && lib[2].access === 'OPEN', 'học viên thấy 3 tài liệu, ghi chú, bắt buộc đọc, quyền tải', lib);
    ok(lib.every((x) => !x.itemUrl || x.itemUrl.startsWith(`/api/learn/${c.slug}/lessons/${les.id}/library/`)), 'liên kết mở đi qua LMS (để ghi nhật ký)');
    const fo = lib[0].files[0];
    const r1 = await lr.get(fo.url.replace(/^\/api/, ''), { raw: true });
    ok(r1.status === 302 && r1.headers.get('location') === `http://thuvien.test/server/api/core/bitstreams/${F.open}/content`, 'mở tệp: chuyển sang tệp trên thư viện', r1.headers.get('location'));
    const r2 = await lr.get(lib[2].files.find((f) => f.id === F.closed).url.replace(/^\/api/, ''), { raw: true });
    ok(r2.status === 302 && r2.headers.get('location') === `http://thuvien.test/bitstreams/${F.closed}/download`, 'tệp hạn chế: chuyển sang trang thư viện để đăng nhập');
    const r3 = await lr.get(lib[0].itemUrl.replace(/^\/api/, ''), { raw: true });
    ok(r3.status === 302 && r3.headers.get('location') === 'http://thuvien.test/handle/123456789/10', 'xem trang tài liệu theo handle');
    ok((await lr.get(`/learn/${c.slug}/lessons/${les.id}/library/${a1.body.id}/open?file=${F.closed}`, { raw: true })).status === 404, 'tệp không thuộc tài liệu bị từ chối (không mở được địa chỉ tùy ý)');
    const other = await newLearner('Chưa ghi danh');
    ok((await other.get(fo.url.replace(/^\/api/, ''), { raw: true })).status === 403, 'người chưa ghi danh không mở qua LMS được');
    await lr.get(fo.url.replace(/^\/api/, ''), { raw: true });
    const recs = (await lr.get('/me/learning-records')).body;
    const st1 = (recs.statements ?? recs).filter?.((s) => s.verb?.id === 'http://adlnet.gov/expapi/verbs/experienced') ?? [];
    ok(st1.length === 2 && st1.every((x) => x.object.id.includes('/xapi/activities/document/') && x.object.definition.type === 'http://id.tincanapi.com/activitytype/document'), 'nhật ký xAPI ghi "đã xem tài liệu" mỗi tài liệu một lần (mở lại trong 5 phút không ghi trùng)', st1.length);
    const rl = (await lr.get(`/learn/${c.slug}/library`)).body;
    ok(rl.total === 3 && rl.libraryName === 'Thư viện số Trường Mẫu' && rl.sections[0].lessons[0].items.length === 3, 'danh mục tài liệu thư viện của cả khóa', rl);
    ok((await lr.get(`/learn/${c.slug}`)).body.libraryCount === 3, 'trang học báo số tài liệu thư viện');

    // Thư viện đổi quyền: tệp tóm tắt thành hạn chế, giáo trình bị gỡ khỏi thư viện
    items[U.mixed].files[0].open = false;
    delete items[U.open];
    const rf = (await gv.post(`/admin/courses/${c.id}/library/refresh`)).body;
    ok(rf.total === 3 && rf.ok === 2 && rf.missing === 1, 'cập nhật từ thư viện: 2 cập nhật, 1 không còn', rf);
    const after = (await lr.get(`/learn/${c.slug}/lessons/${les.id}`)).body.library;
    ok(after[0].access === 'MISSING' && after[0].files.length === 0 && !after[0].itemUrl && after[2].access === 'RESTRICTED', 'học viên thấy ngay quyền mới, không cần xuất bản lại', after.map((x) => x.access));
    ok((await lr.get(`/learn/${c.slug}/lessons/${les.id}/library/${a1.body.id}/open`, { raw: true })).status === 404, 'tài liệu không còn trên thư viện thì không mở');

    ok((await gv.del(`/admin/library-refs/${a3.id}`)).status === 200, 'gỡ tài liệu khỏi bản nháp');
    ok((await lr.get(`/learn/${c.slug}/lessons/${les.id}`)).body.library.length === 3, 'học viên vẫn thấy cho đến khi xuất bản lại');
    await gv.post(`/admin/courses/${c.id}/publish`);
    ok((await lr.get(`/learn/${c.slug}/lessons/${les.id}`)).body.library.length === 2, 'xuất bản lại: tài liệu đã gỡ không còn');
    ok((await gv.post('/admin/library/harvest')).status === 403, 'chỉ quản trị gọi thu thập OAI-PMH');
    ok((await admin.post('/admin/library/harvest')).status === 400, 'chế độ REST không cần thu thập OAI-PMH');

    // Webhook readinglist.updated của UniLib: ký HMAC, khử trùng, chỉ gợi ý (không tự gắn)
    const WH = process.env.LIBRARY_WEBHOOK_SECRET;
    if (!WH) console.log('    (đặt LIBRARY_WEBHOOK_SECRET cho API như CI để thử webhook UniLib)');
    else {
      const send = async (ev, { secret = WH, t = Math.floor(Date.now() / 1000), type = 'application/cloudevents+json' } = {}) => {
        const body = JSON.stringify(ev);
        const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
        const r = await fetch(`${API}/library/webhook/unilib`, { method: 'POST', headers: { 'content-type': type, 'x-unilib-signature': `t=${t},v1=${sig}` }, body });
        const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
        return { status: r.status, body: j };
      };
      const evt = (id, time, ids, code = 'KHMT101') => ({ specversion: '1.0', id, type: 'vn.edu.unilib.readinglist.updated.v1', source: '/unilib/truong-a', tenant: 'truong-a', subject: 'courses/x', time, datacontenttype: 'application/json', data: { courseCode: code, instanceIds: ids } });
      const tag = Date.now().toString(36);
      const code = `KHMT-${tag}`;
      ok((await gv.patch(`/admin/courses/${c.id}`, { libraryCourseCode: code })).status === 200, 'khai mã học phần thư viện cho khóa');
      ok((await gv.get(`/admin/courses/${c.id}/library/suggestions`)).body.open === false, 'chưa có sự kiện thì chưa có gợi ý');
      const e1 = evt(`e1-${tag}`, '2026-12-25T02:00:00.000Z', [U.open, U.mixed, U.print, U.priv], code);
      const r1w = await send(e1);
      ok(r1w.status === 200 && r1w.body.status === 'applied', 'webhook ký đúng (application/cloudevents+json) được nhận', r1w);
      ok((await send(e1)).body.status === 'duplicate', 'giao lại cùng id: bị bỏ, không xử lý hai lần');
      ok((await send(evt(`e0-${tag}`, '2026-12-25T01:00:00.000Z', [U.mixed], code))).body.status === 'stale', 'sự kiện cũ hơn sự kiện đã nhận: bị bỏ');
      ok((await send(evt(`e9-${tag}`, '2026-12-25T05:00:00.000Z', [U.mixed], code), { secret: 'whsec_sai' })).status === 401, 'sai khóa ký: 401');
      ok((await send(evt(`e8-${tag}`, '2026-12-25T05:00:00.000Z', [U.mixed], code), { t: Math.floor(Date.now() / 1000) - 3600 })).status === 401, 'chữ ký quá 5 phút: 401');
      ok((await fetch(`${API}/library/webhook/unilib`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401, 'không có chữ ký: 401');
      ok((await send({ specversion: '1.0', id: `ping-${tag}`, type: 'vn.edu.unilib.webhook.ping.v1', time: '2026-12-25T02:00:00.000Z', data: {} })).body.status === 'ignored', 'ping được nhận, không làm gì');
      const sg = (await gv.get(`/admin/courses/${c.id}/library/suggestions`)).body;
      ok(sg.open === true && sg.items.length === 1 && sg.items[0].itemId === U.print && sg.attached === 2, 'gợi ý: chỉ tài liệu chưa gắn và còn công khai trên thư viện', sg);
      ok((await gv.get(`/admin/courses/${c.id}`)).body.sections[0].lessons[0].libraryRefs.every((x) => x.itemId !== U.print), 'webhook không tự gắn tài liệu vào bài');
      ok((await lr.get(`/admin/courses/${c.id}/library/suggestions`)).status === 403, 'học viên không xem gợi ý');
      ok((await gv.post(`/admin/courses/${c.id}/library/suggestions/dismiss`)).status === 201, 'bỏ qua gợi ý');
      ok((await gv.get(`/admin/courses/${c.id}/library/suggestions`)).body.open === false, 'đã bỏ qua thì không hiện nữa');
      await send(evt(`e3-${tag}`, '2026-12-25T06:00:00.000Z', [U.open, U.mixed, U.print, U.priv], code));
      ok((await gv.get(`/admin/courses/${c.id}/library/suggestions`)).body.open === false, 'sự kiện cùng danh mục không mở lại gợi ý đã bỏ qua');
      await send(evt(`e4-${tag}`, '2026-12-25T07:00:00.000Z', [U.print, U.open, U.mixed], code));
      ok((await gv.get(`/admin/courses/${c.id}/library/suggestions`)).body.open === true, 'danh mục đổi thì gợi ý mở lại');
    }
  } finally {
    ds.close();
  }
}

console.log('31. Cách ly dữ liệu: giữa người học, giữa đơn vị khách hàng, giữa giảng viên');
{
  // LMS chưa bật Row Level Security của PostgreSQL: cách ly nằm ở tầng ứng dụng. Mục này là lưới an toàn,
  // thử trực tiếp từng đường đọc, sửa, xóa dữ liệu của người khác. Thêm đường mới có dữ liệu riêng thì thêm một dòng ở đây.
  const dbUrl31 = process.env.DATABASE_URL.split('?')[0];
  const psql31 = (sql) => execFileSync('psql', [dbUrl31, '-qtA', '-c', sql]).toString().trim();
  const notOpen = (r) => r.status === 403 || r.status === 404; // không đọc, không sửa được; không được trả 200 hay 201
  const A = await newLearner('Học viên A'); const B = await newLearner('Học viên B');
  for (const x of [A, B]) await x.post(`/courses/${SEC}/enroll-free`);
  const ls = (await A.get(`/learn/${SEC}`)).body.sections.flatMap((s) => s.lessons);
  const quiz = ls.find((l) => l.kind === 'QUIZ'); const vid = ls.find((l) => l.kind === 'VIDEO');
  const aAt = await A.post(`/learn/${SEC}/lessons/${quiz.id}/attempts`);
  const aNote = await A.post(`/learn/${SEC}/lessons/${vid.id}/notes`, { body: 'Ghi chú riêng của A', positionSec: 3 });
  ok(aAt.status === 201 && aNote.status === 201, 'A có lượt làm bài và ghi chú');

  ok(notOpen(await B.get(`/learn/attempts/${aAt.body.id}`)), 'B không xem được lượt làm bài của A');
  ok(notOpen(await B.patch(`/learn/attempts/${aAt.body.id}`, { answers: {} })), 'B không sửa được câu trả lời của A');
  ok(notOpen(await B.post(`/learn/attempts/${aAt.body.id}/submit`, {})), 'B không nộp bài thay A');
  ok(notOpen(await B.del(`/learn/notes/${aNote.body.id}`)), 'B không xóa được ghi chú của A');
  ok((await B.get(`/learn/${SEC}/lessons/${vid.id}/notes`)).body.every((n) => n.id !== aNote.body.id), 'danh sách ghi chú của B không có ghi chú của A');
  ok((await A.get(`/learn/attempts/${aAt.body.id}`)).status === 200 && (await A.get(`/learn/${SEC}/lessons/${vid.id}/notes`)).body.length === 1, 'A vẫn đọc được dữ liệu của chính mình');

  // Đơn hàng và hóa đơn
  const aOrder = await A.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY' });
  ok(aOrder.status === 201, 'A tạo đơn hàng', aOrder.body);
  ok(notOpen(await B.get(`/orders/${aOrder.body.code}`)), 'B không xem được đơn hàng của A');
  ok(notOpen(await B.post(`/orders/${aOrder.body.code}/repay`, {})), 'B không thanh toán lại đơn của A');
  ok(!(await B.get('/me/orders')).body.some((o) => o.code === aOrder.body.code), 'danh sách đơn của B không có đơn của A');
  ok(notOpen(await B.get('/admin/orders')) && notOpen(await B.get('/admin/users')) && notOpen(await B.get('/admin/projects')), 'người học không vào được các trang quản trị');

  // Nhật ký học tập: mỗi người chỉ có của mình, định danh bằng mã tài khoản, không kèm email
  const recA = (await A.get('/me/learning-records')).body; const recB = (await B.get('/me/learning-records')).body;
  ok(!JSON.stringify(recA).includes(B.email) && !JSON.stringify(recB).includes(A.email), 'nhật ký học tập không chứa email của người khác');

  // Đơn vị khách hàng: hai đơn vị, mỗi bên chỉ thấy dự án của mình
  const proj = (name, org) => admin.post('/admin/projects', { orgName: org, name, contractNo: `HD-${name}`, seats: 3, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30 * 86400_000).toISOString(), courseIds: [psql31(`SELECT id FROM "Course" WHERE slug = '${SEC}'`)] });
  const px = await proj('Cách ly X', 'Công ty Cách Ly X'); const py = await proj('Cách ly Y', 'Công ty Cách Ly Y');
  ok(px.status === 201 && py.status === 201, 'tạo hai dự án của hai đơn vị khác nhau', [px.body, py.body]);
  const mgrY = await newLearner('Quản lý đơn vị Y');
  const orgY = psql31(`SELECT "orgId" FROM "Project" WHERE id = '${py.body.id}'`);
  psql31(`UPDATE "User" SET role = 'ORG_MANAGER', "orgId" = '${orgY}' WHERE email = '${mgrY.email}'`);
  const mgrY2 = await login(mgrY.email, 'HocTot#2026');
  ok((await mgrY2.get(`/admin/projects/${py.body.id}/report`)).status === 200, 'quản lý đơn vị Y xem được dự án của mình');
  for (const [tên, path] of [['báo cáo', 'report'], ['chi tiết', ''], ['báo cáo Excel', 'report.xlsx']]) {
    ok(notOpen(await mgrY2.get(`/admin/projects/${px.body.id}${path ? '/' + path : ''}`, { raw: true }).then((r) => ({ status: r.status }))), `quản lý đơn vị Y không xem được ${tên} dự án của đơn vị X`);
  }
  ok(notOpen(await mgrY2.post(`/admin/projects/${px.body.id}/invite`, { emails: ['x@khac.vn'] })) && notOpen(await mgrY2.post(`/admin/projects/${px.body.id}/codes`, { count: 1 })), 'quản lý đơn vị Y không mời người hay sinh mã cho dự án của X');
  const listY = (await mgrY2.get('/admin/projects')).body;
  ok(listY.length === 1 && listY[0].id === py.body.id, 'danh sách dự án của quản lý Y chỉ có dự án của Y', listY.map((p) => p.name));
  const mgrNoOrg = await newLearner('Quản lý không đơn vị');
  psql31(`UPDATE "User" SET role = 'ORG_MANAGER' WHERE email = '${mgrNoOrg.email}'`);
  const mgrNoOrg2 = await login(mgrNoOrg.email, 'HocTot#2026');
  ok((await mgrNoOrg2.get('/admin/projects')).body.length === 0 && notOpen(await mgrNoOrg2.get(`/admin/projects/${px.body.id}/report`)), 'quản lý chưa gắn đơn vị không thấy dự án nào');

  // Giảng viên: chỉ sửa khóa mình phụ trách
  const inst2 = await newLearner('Giảng viên hai');
  psql31(`UPDATE "User" SET role = 'INSTRUCTOR' WHERE email = '${inst2.email}'`);
  const inst = await login(inst2.email, 'HocTot#2026');
  const secId = psql31(`SELECT id FROM "Course" WHERE slug = '${SEC}'`);
  ok(notOpen(await inst.patch(`/admin/courses/${secId}`, { title: "Bị chiếm" })) && notOpen(await inst.post(`/admin/courses/${secId}/publish`)), 'giảng viên khác không sửa hay xuất bản khóa của người khác');
  ok(notOpen(await inst.get(`/admin/courses/${secId}/export.imscc`, { raw: true }).then((r) => ({ status: r.status }))), 'giảng viên khác không xuất Common Cartridge khóa của người khác');
  ok(!(await inst.get('/admin/courses')).body.some((c) => c.id === secId), 'danh sách khóa của giảng viên khác không có khóa này');
}

console.log('32. Công thức toán trong bài đọc');
{
  const pv = (await gv.post('/admin/markdown/preview', { body: 'Nghiệm $x_1 = \\frac{-b}{2a}$.\n\n$$\\int_0^1 x\\,dx = \\tfrac12$$\n\nGiá $5 và $10. $\\href{javascript:alert(1)}{x}$' })).body.html ?? '';
  ok(pv.includes('class="katex"') && pv.includes('katex-display') && pv.includes('<math'), 'xem trước dựng công thức trong dòng và khối, có MathML cho trình đọc màn hình');
  ok(pv.includes('$5 và $10'), 'giá tiền không bị coi là công thức');
  ok(!/<a[\s>]|\shref=|<script|<img/i.test(pv), 'công thức không chèn được liên kết hay thẻ nguy hiểm');
}

console.log('33. Công thức trong bài kiểm tra');
{
  const c = (await gv.post('/admin/courses', { title: 'Kiểm tra có công thức' })).body;
  const sec = (await gv.get(`/admin/courses/${c.id}`)).body.sections[0].id;
  const ql = (await gv.post(`/admin/sections/${sec}/lessons`, { title: 'Bài kiểm tra toán', kind: 'QUIZ' })).body;
  const questions = [
    { kind: 'SINGLE', text: 'Đạo hàm của $x^2$ là gì? <b>Chọn một</b>', options: [{ id: 'a', text: '$2x$' }, { id: 'b', text: 'x' }], correct: ['a'], explanation: 'Theo quy tắc $(x^n)\' = n x^{n-1}$' },
    { kind: 'SINGLE', text: 'Giá vé $5 hay $10?', options: [{ id: 'a', text: 'Năm' }, { id: 'b', text: 'Mười' }], correct: ['a'] },
  ];
  ok((await gv.put(`/admin/lessons/${ql.id}/quiz`, { passPercent: 50, timeLimitSec: 300, maxAttempts: 2, questions })).status === 200, 'lưu bài kiểm tra có công thức');
  const pi = (await gv.post('/admin/markdown/preview-inline', { body: 'Cho $\\frac{a}{b}$' })).body;
  ok(pi.html?.includes('class="katex"'), 'xem trước công thức của câu hỏi ở back-office');
  ok((await gv.post('/admin/markdown/preview-inline', { body: 'Không có' })).body.html === null, 'chữ không có công thức: không dựng');
  ok((await gv.patch(`/admin/courses/${c.id}`, { accessMode: 'FREE', summary: 'Khóa thử công thức quiz', category: 'Toán' })).status === 200, 'đặt khóa miễn phí');
  ok((await gv.post(`/admin/courses/${c.id}/publish`)).status === 201, 'xuất bản khóa');
  const slug = (await gv.get('/admin/courses')).body.find((x) => x.id === c.id).slug;
  const l = await newLearner('Học viên công thức');
  await l.post(`/courses/${slug}/enroll-free`);
  const lessonId = (await l.get(`/learn/${slug}`)).body.sections.flatMap((x) => x.lessons).find((x) => x.kind === 'QUIZ').id;
  const at = await l.post(`/learn/${slug}/lessons/${lessonId}/attempts`);
  const [q1, q2] = at.body.questions;
  ok(q1.textHtml?.includes('class="katex"') && q1.options.find((o) => o.id === 'a').html?.includes('katex') && q1.options.find((o) => o.id === 'b').html === undefined, 'trang làm bài: câu và đáp án có công thức được dựng, đáp án thường giữ chữ', q1);
  ok(!/<b>/.test(q1.textHtml) && q1.textHtml.includes('&lt;b&gt;'), 'HTML do người soạn gõ trong câu hỏi bị thoát, không chạy được');
  ok(q2.textHtml === undefined, 'giá tiền "$5 hay $10" không bị coi là công thức');
  ok(!JSON.stringify(at.body).includes('"correct"') && !JSON.stringify(at.body).includes('explanation'), 'đề chưa nộp không lộ đáp án hay giải thích');
  const sub = await l.post(`/learn/attempts/${at.body.id}/submit`, { answers: { [q1.id]: ['a'], [q2.id]: ['a'] } });
  const sq = sub.body.questions.find((x) => x.id === q1.id);
  ok(sub.body.scorePercent === 100 && sq.explanationHtml?.includes('katex'), 'nộp xong: giải thích có công thức được dựng', sq);
}

console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
