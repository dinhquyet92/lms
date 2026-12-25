import { expect, test } from '@playwright/test';
import { collectPageErrors, WEB } from './helpers';

test.describe('Trang công khai', () => {
  test('trang chủ, tìm kiếm không dấu, trang khóa học', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Khám phá' }).first()).toBeVisible();

    await page.goto('/search?q=nestjs');
    await expect(page.getByText('Lập trình NestJS thực chiến').first()).toBeVisible();
    // gõ không dấu vẫn tìm ra khóa có dấu
    await page.goto('/search?q=phan+tich+du+lieu');
    await expect(page.getByText('Phân tích dữ liệu với SQL').first()).toBeVisible();

    await page.goto('/courses/phan-tich-du-lieu-voi-sql');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Phân tích dữ liệu');
    await expect(page.getByText('790.000').first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('sitemap, robots và tra cứu chứng chỉ sai mã', async ({ page, request }) => {
    const sm = await request.get(`${WEB}/sitemap.xml`);
    expect(sm.ok()).toBe(true);
    expect(await sm.text()).toContain('/courses/');
    expect((await request.get(`${WEB}/robots.txt`)).ok()).toBe(true);

    await page.goto('/certificates/LMS-KHONG-TON-TAI');
    await expect(page.getByText(/không tìm thấy|không hợp lệ|không có/i).first()).toBeVisible();
  });

  test('chưa đăng nhập vào Học của tôi thì bị đưa tới trang đăng nhập', async ({ page }) => {
    await page.goto('/my-learning');
    await expect(page).toHaveURL(/\/login/);
  });

  test('sai mật khẩu báo lỗi, không vào được', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type=email]').fill('hocvien@demo.vn');
    await page.locator('input[type=password]').fill('Sai-mat-khau-1');
    await page.locator('form button.btn-lg').click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator('[role=alert], .alert, .error').first()).toBeVisible();
  });
});
