// Thử tải video thẳng lên kho S3 (chạy khi STORAGE_DRIVER=s3, kho ở 127.0.0.1:8333, bucket lms, sau prisma db seed): node scripts/s3-direct-upload.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const API = 'http://127.0.0.1:4000';
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, JSON.stringify(x ?? '').slice(0, 400)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ip = 200;
function client() {
  let cookie = ''; const myIp = `10.77.0.${ip++}`;
  const call = async (method, path, body) => {
    const headers = { cookie, 'x-forwarded-for': myIp, 'x-lms-csrf': '1' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), patch: (p, b) => call('PATCH', p, b) };
}
const gv = client();
ok((await gv.post('/auth/login', { email: 'giangvien@demo.vn', password: 'Demo@1234' })).status === 201, 'giảng viên đăng nhập');
const mode = (await gv.get('/admin/media/upload-mode')).body;
ok(mode.direct === true && mode.maxBytes === 5 * 1024 ** 3, 'kho S3: giao diện được báo tải thẳng', mode);

const dir = mkdtempSync(join(tmpdir(), 'direct-'));
const src = join(dir, 'a.mp4');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=8', '-f', 'lavfi', '-i', 'sine=duration=8', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
const buf = readFileSync(src);

ok((await gv.post('/admin/media/uploads', { filename: 'x.exe', sizeBytes: 10 })).status === 400, 'đuôi tệp lạ bị từ chối');
ok((await gv.post('/admin/media/uploads', { filename: 'x.mp4', sizeBytes: 6 * 1024 ** 3 })).status === 400, 'quá 5 GB bị từ chối');
const st = await gv.post('/admin/media/uploads', { filename: 'Bài giảng tải thẳng.mp4', sizeBytes: buf.length });
ok(st.status === 201 && /^http:\/\/127\.0\.0\.1:8333\/lms\/originals\//.test(st.body.url) && /X-Amz-Signature=/.test(st.body.url), 'cấp URL có chữ ký tới kho', st.body);
ok((await gv.get(`/admin/media/${st.body.id}`)).body.status === 'PENDING_UPLOAD', 'bản ghi ở trạng thái chờ tải lên');
ok((await gv.post(`/admin/media/${st.body.id}/complete`)).status === 400, 'báo xong khi chưa có file: bị từ chối');
const bad = await fetch(st.body.url.replace(/X-Amz-Signature=[0-9a-f]+/, 'X-Amz-Signature=' + '0'.repeat(64)), { method: 'PUT', headers: st.body.headers, body: buf });
ok(bad.status === 403, 'URL sửa chữ ký bị kho từ chối', bad.status);
const put = await fetch(st.body.url, { method: 'PUT', headers: st.body.headers, body: buf });
ok(put.status === 200, 'trình duyệt PUT thẳng lên kho', put.status);
const done = await gv.post(`/admin/media/${st.body.id}/complete`);
ok(done.status === 201 && ['UPLOADED', 'PROCESSING', 'READY'].includes(done.body.status), 'báo xong: giao cho worker chuyển mã', done.body);
ok((await gv.post(`/admin/media/${st.body.id}/complete`)).status === 201, 'báo xong lần hai không sinh việc trùng');
let a; for (let i = 0; i < 60; i++) { a = (await gv.get(`/admin/media/${st.body.id}`)).body; if (a.status === 'READY' || a.status === 'FAILED') break; await sleep(1000); }
ok(a.status === 'READY' && a.renditions.length >= 1, 'chuyển mã xong từ file trên kho S3', a);

// Khai sai cỡ: file bị xóa, bản ghi bị xóa
const st2 = await gv.post('/admin/media/uploads', { filename: 'b.mp4', sizeBytes: buf.length + 5 });
await fetch(st2.body.url, { method: 'PUT', headers: st2.body.headers, body: buf });
const d2 = await gv.post(`/admin/media/${st2.body.id}/complete`);
ok(d2.status === 400 && (await gv.get(`/admin/media/${st2.body.id}`)).status === 404, 'file khác cỡ đã khai: xóa và báo tải lại', d2.body);

// Tệp giả video tải thẳng: worker báo lỗi gọn, không lộ đường dẫn
const fake = Buffer.from('#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n');
const st3 = await gv.post('/admin/media/uploads', { filename: 'gia.mp4', sizeBytes: fake.length });
await fetch(st3.body.url, { method: 'PUT', headers: st3.body.headers, body: fake });
await gv.post(`/admin/media/${st3.body.id}/complete`);
let f; for (let i = 0; i < 30; i++) { f = (await gv.get(`/admin/media/${st3.body.id}`)).body; if (f.status === 'FAILED' || f.status === 'READY') break; await sleep(1000); }
ok(f.status === 'FAILED' && !/\/tmp|\/var/.test(f.error), 'tệp giả video: lỗi gọn, không lộ đường dẫn', f);

console.log(`Kết quả: ${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
