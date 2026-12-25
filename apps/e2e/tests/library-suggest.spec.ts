import { expect, test } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { authFile } from '../global-setup';
import { ADMIN, WEB, collectPageErrors } from './helpers';

// Cần API chạy với LIBRARY_DSPACE_URL=http://127.0.0.1:4970/server và LIBRARY_WEBHOOK_SECRET như ci.yml.
const SECRET = process.env.E2E_LIBRARY_WEBHOOK_SECRET ?? 'whsec_ci-0123456789abcdef0123456789abcdef';
const ZIP = readFileSync(resolve(__dirname, '../../api/samples/mat-khau-scorm12.zip'));
const ID_ZIP = 'aaaaaaaa-0000-4000-8000-000000000001';
const ID_DOC = 'aaaaaaaa-0000-4000-8000-000000000002';
const BS_ZIP = 'bbbbbbbb-0000-4000-8000-000000000001';
const BS_DOC = 'bbbbbbbb-0000-4000-8000-000000000002';

const md = (title: string) => ({ 'dc.title': [{ value: title, language: 'vi', place: 0 }], 'dc.contributor.author': [{ value: 'Tác giả mẫu', place: 0 }], 'dc.date.issued': [{ value: '2026', place: 0 }] });
const ITEMS: Record<string, { name: string; file: { uuid: string; name: string; size: number } }> = {
  [ID_ZIP]: { name: 'Gói bài giảng An toàn mật khẩu', file: { uuid: BS_ZIP, name: 'goi-scorm.zip', size: ZIP.length } },
  [ID_DOC]: { name: 'Giáo trình An toàn thông tin', file: { uuid: BS_DOC, name: 'giao-trinh.pdf', size: 1000 } },
};

test('gợi ý tài liệu từ webhook và nhập gói SCORM từ thư viện, bấm hết luồng', async ({ browser }) => {
  const headers = { 'x-lms-csrf': '1' };
  const hits: string[] = [];
  const ds = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    hits.push(u.pathname);
    const send = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/server/api') return send(200, { dspaceName: 'Thư viện thử', dspaceVersion: 'UniLib 1.0', dspaceUI: 'http://thuvien.test', dspaceServer: 'http://127.0.0.1:4970/server' });
    if (u.pathname === '/server/api/discover/search/objects') {
      const objs = Object.entries(ITEMS).map(([uuid, x]) => ({ _embedded: { indexableObject: { uuid, handle: `1/${uuid.slice(-1)}`, name: x.name, metadata: md(x.name) } } }));
      return send(200, { _embedded: { searchResult: { page: { totalElements: objs.length }, _embedded: { objects: objs } } } });
    }
    const m = /^\/server\/api\/core\/items\/([0-9a-f-]{36})$/.exec(u.pathname);
    if (m && ITEMS[m[1]]) {
      const x = ITEMS[m[1]];
      return send(200, { uuid: m[1], handle: `1/${m[1].slice(-1)}`, name: x.name, withdrawn: false, metadata: md(x.name),
        _embedded: { bundles: { _embedded: { bundles: [{ name: 'ORIGINAL', _embedded: { bitstreams: { _embedded: { bitstreams: [{ uuid: x.file.uuid, name: x.file.name, sizeBytes: x.file.size }] } } } }] } } } });
    }
    if (u.pathname === '/server/api/authz/authorizations/search/object') return send(200, { page: { totalElements: 1 } });
    if (u.pathname === `/server/api/core/bitstreams/${BS_ZIP}/content`) { res.writeHead(200, { 'content-type': 'application/zip' }); return res.end(ZIP); }
    send(404, {});
  });
  await new Promise<void>((r, e) => { ds.once('error', e); ds.listen(4970, '127.0.0.1', r); });

  const admin = await browser.newContext({ storageState: authFile('admin') });
  try {
    const stamp = Date.now();
    const code = `ATTT-${stamp}`;
    const course = await (await admin.request.post(`${ADMIN}/api/admin/courses`, { headers, data: { title: `An toàn thông tin ${stamp}` } })).json();
    const draft = await (await admin.request.get(`${ADMIN}/api/admin/courses/${course.id}`)).json();
    const sec = draft.sections[0].id;
    const textLesson = await (await admin.request.post(`${ADMIN}/api/admin/sections/${sec}/lessons`, { headers, data: { title: 'Bài đọc mở đầu', kind: 'TEXT' } })).json();
    const pkgLesson = await (await admin.request.post(`${ADMIN}/api/admin/sections/${sec}/lessons`, { headers, data: { title: 'Bài gói SCORM', kind: 'PACKAGE' } })).json();

    const page = await admin.newPage();
    const errors = collectPageErrors(page);

    // 1. Khai mã học phần ở giao diện
    await page.goto(`${ADMIN}/courses/${course.id}?tab=info`);
    await page.getByLabel('Mã học phần ở thư viện').fill(code);
    await page.locator('.card', { has: page.getByRole('heading', { name: 'Học phần ở thư viện số' }) }).getByRole('button', { name: 'Lưu', exact: true }).click();
    await expect(page.getByText('Đã lưu mã học phần')).toBeVisible();

    // 2. Chưa có sự kiện: không có gợi ý
    await page.reload();
    await expect(page.getByText('Không có tài liệu mới cần gắn.')).toBeVisible();

    // 3. UniLib gửi webhook ký đúng
    const t = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ specversion: '1.0', id: `ev-${stamp}`, type: 'vn.edu.unilib.readinglist.updated.v1', source: '/unilib/truong-a', time: new Date().toISOString(), data: { courseCode: code, instanceIds: [ID_DOC, ID_ZIP] } });
    const sig = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    const wh = await admin.request.post(`${WEB}/api/library/webhook/unilib`, { headers: { 'content-type': 'application/cloudevents+json', 'x-unilib-signature': `t=${t},v1=${sig}` }, data: body });
    expect(wh.status()).toBe(200);
    expect((await wh.json()).status).toBe('applied');

    // 4. Giảng viên thấy gợi ý và gắn một tài liệu vào bài đọc
    await page.reload();
    await expect(page.getByText('Tài liệu mới từ thư viện (2)')).toBeVisible();
    const docCard = page.locator('.card.card-pad', { hasText: 'Giáo trình An toàn thông tin' }).last();
    await docCard.getByLabel(/Bài gắn tài liệu/).selectOption(textLesson.id);
    await docCard.getByRole('button', { name: 'Gắn', exact: true }).click();
    await expect(page.getByText('Đã gắn tài liệu vào bài')).toBeVisible();
    await expect(page.getByText('Tài liệu mới từ thư viện (1)')).toBeVisible();
    const after = await (await admin.request.get(`${ADMIN}/api/admin/courses/${course.id}`)).json();
    const refs = after.sections[0].lessons.find((l: any) => l.id === textLesson.id).libraryRefs;
    expect(refs.map((r: any) => r.itemId)).toEqual([ID_DOC]);

    // 5. Bỏ qua phần còn lại
    await page.getByRole('button', { name: 'Bỏ qua tất cả' }).click();
    await expect(page.getByText('Đã bỏ qua gợi ý')).toBeVisible();
    await expect(page.getByText('Không có tài liệu mới cần gắn.')).toBeVisible();

    // 6. Nhập gói SCORM từ thư viện vào bài gói
    await page.goto(`${ADMIN}/courses/${course.id}?tab=content&lesson=${pkgLesson.id}`);
    await expect(page.getByText('Bài chưa có gói.')).toBeVisible();
    const pkg = page.locator('.card', { has: page.getByRole('heading', { name: 'Gói nội dung SCORM, cmi5' }) });
    await pkg.getByRole('button', { name: 'Nhập gói từ thư viện số' }).click();
    await pkg.getByRole('button', { name: 'Tìm', exact: true }).click();
    await expect(pkg.getByText('2 tài liệu')).toBeVisible();
    // tài liệu không có tệp .zip: báo lỗi rõ ràng
    const docRow = pkg.locator('li.lib-row', { hasText: 'Giáo trình An toàn thông tin' });
    await docRow.getByRole('button', { name: 'Chọn' }).click();
    await docRow.getByRole('button', { name: 'Nhập làm gói của bài' }).click();
    await expect(page.getByText('Tài liệu này không có tệp .zip')).toBeVisible();
    // tài liệu có đúng một .zip mở: nhập được
    const zipRow = pkg.locator('li.lib-row', { hasText: 'Gói bài giảng An toàn mật khẩu' });
    await zipRow.getByRole('button', { name: 'Chọn' }).click();
    await zipRow.getByRole('button', { name: 'Nhập làm gói của bài' }).click();
    await expect(page.getByText(/Đã nhập gói SCORM 1\.2/)).toBeVisible();
    await expect(page.locator('dl.kv')).toContainText('SCORM 1.2');
    await expect(page.locator('dl.kv')).toContainText('goi-scorm.zip');
    expect(hits).toContain(`/server/api/core/bitstreams/${BS_ZIP}/content`);

    // 7. Cùng gói ở API: bài đã có gói
    const info = await (await admin.request.get(`${ADMIN}/api/admin/lessons/${pkgLesson.id}/package`)).json();
    expect(info.package.standard).toBe('SCORM12');
    expect(errors).toEqual([]);
  } finally {
    await admin.close();
    ds.close();
  }
});
