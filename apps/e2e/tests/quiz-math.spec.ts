import { expect, test } from '@playwright/test';
import { authFile } from '../global-setup';
import { ADMIN, WEB, collectPageErrors } from './helpers';

// Khóa miễn phí mới có bài kiểm tra chứa công thức: câu hỏi, đáp án và giải thích sau khi nộp đều dựng bằng KaTeX.
test('công thức trong bài kiểm tra hiện đúng, đáp án thường giữ nguyên chữ', async ({ browser }) => {
  const headers = { 'x-lms-csrf': '1' };
  const admin = await browser.newContext({ storageState: authFile('admin') });
  const learner = await browser.newContext({ storageState: authFile('hocvien') });
  try {
    const stamp = Date.now();
    const course = await (await admin.request.post(`${ADMIN}/api/admin/courses`, { headers, data: { title: `Đạo hàm ${stamp}` } })).json();
    const draft = await (await admin.request.get(`${ADMIN}/api/admin/courses/${course.id}`)).json();
    const lesson = await (await admin.request.post(`${ADMIN}/api/admin/sections/${draft.sections[0].id}/lessons`, { headers, data: { title: 'Kiểm tra đạo hàm', kind: 'QUIZ' } })).json();
    const questions = [{ kind: 'SINGLE', text: 'Đạo hàm của $x^2$ là gì?', options: [{ id: 'a', text: '$2x$' }, { id: 'b', text: 'Không biết' }], correct: ['a'], explanation: 'Vì $(x^n)\' = n x^{n-1}$' }];
    expect((await admin.request.put(`${ADMIN}/api/admin/lessons/${lesson.id}/quiz`, { headers, data: { passPercent: 50, timeLimitSec: 300, maxAttempts: 2, questions } })).status()).toBe(200);
    expect((await admin.request.patch(`${ADMIN}/api/admin/courses/${course.id}`, { headers, data: { accessMode: 'FREE', summary: 'Thử công thức quiz', category: 'Toán' } })).status()).toBe(200);
    expect((await admin.request.post(`${ADMIN}/api/admin/courses/${course.id}/publish`, { headers })).status()).toBe(201);
    expect((await learner.request.post(`${WEB}/api/courses/${course.slug}/enroll-free`, { headers })).status()).toBe(201);

    // Back-office: xem trước công thức của câu hỏi
    const ap = await admin.newPage();
    const adminErrors = collectPageErrors(ap);
    await ap.goto(`${ADMIN}/courses/${course.id}?tab=content&lesson=${lesson.id}`);
    await ap.getByRole('button', { name: 'Xem trước công thức: câu hỏi' }).click();
    await expect(ap.locator('.md-preview .katex').first()).toBeVisible();
    await ap.getByRole('button', { name: 'Xem trước công thức: giải thích' }).click();
    await expect(ap.locator('.md-preview .katex')).toHaveCount(2);
    expect(adminErrors).toEqual([]);

    const page = await learner.newPage();
    const errors = collectPageErrors(page);
    await page.goto(`${WEB}/learn/${course.slug}`);
    await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
    const q = page.locator('fieldset.quiz-q');
    await expect(q.locator('.katex').first()).toBeVisible();
    await expect(q.locator('.quiz-opt').first().locator('.katex')).toBeVisible();
    await expect(q.locator('.quiz-opt').nth(1)).toContainText('Không biết');
    await q.locator('.quiz-opt').first().locator('input').check();
    await page.getByRole('button', { name: 'Nộp bài' }).click();
    await expect(q.locator('p.sub .katex')).toBeVisible();
    const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => /KaTeX/.test(f.family) && f.status === 'loaded').length; });
    expect(fonts).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally {
    await admin.close();
    await learner.close();
  }
});
