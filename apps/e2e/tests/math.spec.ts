import { expect, test } from '@playwright/test';
import { authFile } from '../global-setup';
import { ADMIN, WEB, collectPageErrors } from './helpers';

// Tạo khóa miễn phí mới có bài đọc chứa công thức, nên không đụng tới khóa mẫu của các bài thử khác.
test('công thức toán hiện đúng trên trang học, không lỗi JavaScript', async ({ browser }) => {
  const headers = { 'x-lms-csrf': '1' };
  const admin = await browser.newContext({ storageState: authFile('admin') });
  const learner = await browser.newContext({ storageState: authFile('hocvien') });
  try {
    const stamp = Date.now();
    const created = await admin.request.post(`${ADMIN}/api/admin/courses`, { headers, data: { title: `Toán rời rạc ${stamp}` } });
    expect(created.status()).toBe(201);
    const course = await created.json();
    const draft = await (await admin.request.get(`${ADMIN}/api/admin/courses/${course.id}`)).json();
    const lesson = await (await admin.request.post(`${ADMIN}/api/admin/sections/${draft.sections[0].id}/lessons`, { headers, data: { title: 'Tổng cấp số cộng', kind: 'TEXT' } })).json();
    const body = 'Tổng $S_n = \\frac{n(n+1)}{2}$ với giá vé $5 và $10.\n\n$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$';
    expect((await admin.request.patch(`${ADMIN}/api/admin/lessons/${lesson.id}`, { headers, data: { body, bodyFormat: 'MARKDOWN', durationSec: 60 } })).status()).toBe(200);
    expect((await admin.request.patch(`${ADMIN}/api/admin/courses/${course.id}`, { headers, data: { accessMode: 'FREE', summary: 'Thử công thức', category: 'Toán' } })).status()).toBe(200);
    expect((await admin.request.post(`${ADMIN}/api/admin/courses/${course.id}/publish`, { headers })).status()).toBe(201);
    expect((await learner.request.post(`${WEB}/api/courses/${course.slug}/enroll-free`, { headers })).status()).toBe(201);

    const page = await learner.newPage();
    const errors = collectPageErrors(page);
    await page.goto(`${WEB}/learn/${course.slug}`);
    await expect(page.locator('.prose .katex').first()).toBeVisible();
    await expect(page.locator('.prose .katex-display')).toHaveCount(1);
    await expect(page.locator('.prose')).toContainText('giá vé $5 và $10');
    // CSS và phông KaTeX đã nạp: công thức khối có chiều cao thật, không rơi về chữ thường
    const box = await page.locator('.prose .katex-display').boundingBox();
    expect(box && box.height).toBeGreaterThan(20);
    const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => /KaTeX/.test(f.family) && f.status === 'loaded').length; });
    expect(fonts).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await page.screenshot({ path: '/tmp/math-learn.png' });
  } finally {
    await admin.close();
    await learner.close();
  }
});
