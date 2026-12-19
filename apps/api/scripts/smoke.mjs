// Kiểm thử đầu-cuối qua HTTP các luồng chính. Chạy: node scripts/smoke.mjs (API ở cổng 4000, worker đang chạy)
import ExcelJS from 'exceljs';

const API = process.env.API ?? 'http://127.0.0.1:4000';
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client() {
  let cookie = '';
  const call = async (method, path, body, { csrf = true, raw = false, form } = {}) => {
    const headers = { cookie };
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
  return { get: (p, o) => call('GET', p, undefined, o), post: (p, b, o) => call('POST', p, b, o), patch: (p, b, o) => call('PATCH', p, b, o) };
}
async function login(email, password = 'Demo@1234') {
  const c = client(); const r = await c.post('/auth/login', { email, password });
  if (r.status !== 201) throw new Error('login fail ' + email + JSON.stringify(r.body));
  return c;
}
const waitFor = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; };

console.log('1. Danh mục và khóa miễn phí');
const anon = client();
const cat = await anon.get('/courses');
ok(cat.body.length === 3 && !cat.body.some((c) => c.accessMode === 'PRIVATE'), 'danh mục công khai không có khóa riêng tư');
ok((await anon.get('/courses/quy-trinh-noi-bo-abc')).status === 404, 'khóa riêng tư trả 404 khi chưa có quyền');
ok((await anon.post('/auth/register', { email: 'x@y.vn', fullName: 'X', password: 'abcdefgh' }, { csrf: false })).status === 403, 'thiếu header CSRF bị chặn');
const u = client();
const email = `moi${Date.now()}@demo.vn`;
ok((await u.post('/auth/register', { email, fullName: 'Người học mới', password: 'MatKhau@123' })).status === 201, 'đăng ký tài khoản');
ok((await u.get('/learn/nhap-mon-an-toan-thong-tin')).status === 403, 'chưa ghi danh thì không vào học được');
ok((await u.post('/courses/nhap-mon-an-toan-thong-tin/enroll-free')).status === 201, 'ghi danh khóa miễn phí');
const learn = await u.get('/learn/nhap-mon-an-toan-thong-tin');
ok(learn.status === 200 && learn.body.total === 4, 'vào trang học, có 4 bài');
const firstLesson = learn.body.sections[0].lessons[0];
const les = await u.get(`/learn/nhap-mon-an-toan-thong-tin/lessons/${firstLesson.id}`);
ok(les.body.playlistUrl?.includes('/api/media/'), 'bài video có URL HLS có chữ ký');
ok((await u.post(`/learn/lessons/${firstLesson.id}/progress`, { completed: true })).status === 201, 'đánh dấu hoàn thành bài');
ok((await u.post('/courses/lap-trinh-nestjs-thuc-chien/enroll-free')).status === 400, 'không ghi danh miễn phí được khóa trả phí');

console.log('2. Video HLS mã hóa');
const mediaPath = les.body.playlistUrl.replace('/api', '');
const pl = await u.get(mediaPath);
ok(pl.status === 200 && String(pl.body).includes('#EXT-X-KEY:METHOD=AES-128'), 'danh sách phát HLS mã hóa AES-128');
const keyPath = String(pl.body).match(/URI="([^"]+)"/)[1].replace('/api', '');
const k = await u.get(keyPath, { raw: true });
ok(k.status === 200 && (await k.arrayBuffer()).byteLength === 16, 'lấy được khóa giải mã khi có phiên và quyền');
ok((await anon.get(keyPath)).status === 401, 'không có phiên thì không lấy được khóa');
ok((await anon.get(mediaPath.replace(/t=[^&]+/, 't=bad'))).status === 403, 'URL sai chữ ký bị từ chối');

console.log('3. Mua lẻ qua VNPay (cổng giả lập, IPN có chữ ký thật)');
const q = await u.post('/orders/quote', { courseSlug: 'quan-tri-du-an-agile', couponCode: 'GIAM20' });
ok(q.body.totalVnd === 1192000, 'mã GIAM20 giảm 20%: 1.490.000 → 1.192.000', q.body);
const order = await u.post('/orders', { courseSlug: 'quan-tri-du-an-agile', method: 'VNPAY', couponCode: 'GIAM20' });
ok(order.status === 201 && order.body.payUrl.includes('vnp_SecureHash='), 'tạo đơn và URL thanh toán có chữ ký');
const payQs = order.body.payUrl.split('?')[1];
ok(new URLSearchParams(payQs).get('vnp_Amount') === '119200000', 'vnp_Amount = số tiền × 100');
const before = await u.get(`/orders/${order.body.code}`);
ok(before.body.status === 'PENDING' && !before.body.accessGranted, 'trước khi trả: đơn chờ, chưa có quyền');
const mock = await u.post('/payments/vnpay/mock', { query: payQs, result: 'success' });
ok(mock.body.ipn?.RspCode === '00', 'IPN trả RspCode 00', mock.body);
ok(await waitFor(async () => (await u.get(`/orders/${order.body.code}`)).body.accessGranted), 'worker cấp quyền học từ outbox');
const retQs = mock.body.redirect.split('?')[1];
const replay = await anon.get(`/payments/vnpay/ipn?${retQs}`);
ok(replay.body.RspCode === '02', 'IPN lặp lại trả 02, không xử lý lại');
const tampered = new URLSearchParams(retQs); tampered.set('vnp_Amount', '100');
ok((await anon.get(`/payments/vnpay/ipn?${tampered}`)).body.RspCode === '97', 'IPN bị sửa số tiền trả 97 (sai chữ ký)');
ok((await u.post('/orders', { courseSlug: 'quan-tri-du-an-agile', method: 'VNPAY' })).status === 409, 'đã có quyền thì không tạo đơn mua lại');

console.log('4. VNPay báo hủy');
const u2 = client();
await u2.post('/auth/register', { email: `huy${Date.now()}@demo.vn`, fullName: 'Người hủy', password: 'MatKhau@123' });
const o2 = await u2.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY' });
const m2 = await u2.post('/payments/vnpay/mock', { query: o2.body.payUrl.split('?')[1], result: 'cancel' });
ok(m2.body.ipn.RspCode === '00' && (await u2.get(`/orders/${o2.body.code}`)).body.status === 'CANCELLED', 'khách hủy: đơn chuyển sang Đã hủy, không cấp quyền');

console.log('5. Chuyển khoản, kế toán xác nhận');
const o3 = await u2.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'BANK_TRANSFER' });
const o3d = await u2.get(`/orders/${o3.body.code}`);
ok(o3d.body.bank?.content === o3.body.code, 'hiện thông tin chuyển khoản với nội dung là mã đơn');
ok((await u2.get('/admin/orders')).status === 403, 'người học không vào được back-office');
const acc = await login('ketoan@demo.vn');
const pend = await acc.get('/admin/orders?status=PENDING&method=BANK_TRANSFER');
const target = pend.body.find((x) => x.code === o3.body.code);
ok(!!target, 'kế toán thấy đơn chờ xác nhận');
ok((await acc.post(`/admin/orders/${target.id}/confirm-transfer`, { note: 'Đã nhận tiền, sao kê 19/12' })).status === 201, 'kế toán xác nhận');
ok((await acc.post(`/admin/orders/${target.id}/confirm-transfer`, {})).status === 409, 'xác nhận lần hai bị chặn');
ok(await waitFor(async () => (await u2.get(`/orders/${o3.body.code}`)).body.accessGranted), 'cấp quyền sau khi kế toán xác nhận');

console.log('6. Mã giảm giá 100%');
const u3 = client();
await u3.post('/auth/register', { email: `tang${Date.now()}@demo.vn`, fullName: 'Được tặng', password: 'MatKhau@123' });
const o4 = await u3.post('/orders', { courseSlug: 'lap-trinh-nestjs-thuc-chien', method: 'VNPAY', couponCode: 'TANG100' });
ok(o4.body.method === 'FREE_COUPON' && o4.body.payUrl === null, 'tổng 0đ: không qua cổng thanh toán');
ok(await waitFor(async () => (await u3.get(`/orders/${o4.body.code}`)).body.accessGranted), 'cấp quyền ngay');

console.log('7. Dự án B2B: mã kích hoạt');
ok((await u3.post('/activate', { code: 'SAI-SAI-SAI-SAI' })).status === 400, 'mã sai bị từ chối');
const red = await u3.post('/activate', { code: 'abcd efgh jklm 2027' });
ok(red.status === 201 && red.body.courses.length === 2, 'nhập mã (không phân biệt hoa thường, dấu cách) được 2 khóa', red.body);
ok((await u3.get('/courses/quy-trinh-noi-bo-abc')).status === 200, 'giờ thấy được khóa riêng tư');
const u4 = client();
await u4.post('/auth/register', { email: `ma${Date.now()}@demo.vn`, fullName: 'Người thứ hai', password: 'MatKhau@123' });
ok((await u4.post('/activate', { code: 'ABCD-EFGH-JKLM-2027' })).status === 409, 'mã đã dùng không dùng lại được');

console.log('8. Dự án B2B: Excel, lời mời, báo cáo');
const admin = await login('admin@demo.vn');
const projects = await admin.get('/admin/projects');
const pid = projects.body[0].id;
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
ok((await nv.post(`/auth/setup/${setupToken}`, { password: 'MatKhau@123' })).status === 201, 'nhân viên nhập từ Excel đặt mật khẩu qua link email');
ok((await nv.get('/me/courses')).body.length === 2, 'và thấy 2 khóa của dự án');
const codes = await admin.post(`/admin/projects/${pid}/codes`, { count: 3 });
ok(codes.body.codes.length === 3 && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(codes.body.codes[0]), 'sinh 3 mã kích hoạt 16 ký tự');
const rep = await admin.get(`/admin/projects/${pid}/report`);
ok(rep.body.rows.length >= 9 && rep.body.courses.length === 2, 'báo cáo tiến độ nhóm', rep.body.summary);
const x = await admin.get(`/admin/projects/${pid}/report.xlsx`, { raw: true });
ok(x.status === 200 && x.headers.get('content-type').includes('spreadsheetml'), 'xuất báo cáo Excel');
const mgr = await login('quanly@abc.vn');
ok((await mgr.get(`/admin/projects/${pid}/report`)).status === 200, 'quản lý đơn vị ABC xem được báo cáo dự án của mình');
ok((await mgr.post(`/admin/projects/${pid}/codes`, { count: 1 })).status === 403, 'quản lý đơn vị không sinh mã được');
ok((await acc.get(`/admin/projects/${pid}/report`)).status === 403, 'kế toán không xem báo cáo dự án');

console.log('9. Lời mời chấp nhận đúng email');
const invMail = (await admin.get('/admin/mailbox')).body.find((m) => m.to === 'loimoi@abc.vn');
const invToken = invMail.body.match(/invite\/([\w-]+)/)[1];
ok((await u4.post(`/invites/${invToken}/accept`)).status === 403, 'người khác không dùng được lời mời');
const lm = client(); await lm.post('/auth/register', { email: 'loimoi@abc.vn', fullName: 'Người được mời', password: 'MatKhau@123' });
ok((await lm.post(`/invites/${invToken}/accept`)).status === 201, 'đúng người: nhận lời mời, được cấp quyền');

console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
