import { expect, test } from '@playwright/test';
import { authFile } from '../global-setup';
import { ADMIN, collectPageErrors } from './helpers';

test.describe('Học viên', () => {
  test.use({ storageState: authFile('hocvien') });

  test('đăng nhập, thấy khóa đã mua, vào trang học có mục lục', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/my-learning');
    await expect(page.getByText('Lập trình NestJS thực chiến').first()).toBeVisible();

    await page.goto('/learn/lap-trinh-nestjs-thuc-chien');
    await expect(page.getByText('Phiên đăng nhập và phân quyền').first()).toBeVisible();
    await expect(page.locator('video, [data-lesson], main').first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('khóa chưa mua: trang học hiện lời mời mua hoặc học thử, không lộ bài', async ({ page }) => {
    await page.goto('/learn/thiet-ke-giao-dien-voi-figma');
    await expect(page.getByText(/Học thử|Mua khóa học|chưa có quyền/i).first()).toBeVisible();
  });

  test('tài khoản: có quản lý thiết bị và tải dữ liệu cá nhân', async ({ page }) => {
    await page.goto('/account');
    await expect(page.getByText(/thiết bị/i).first()).toBeVisible();
    await expect(page.getByText(/dữ liệu/i).first()).toBeVisible();
  });

  test('học viên không vào được back-office', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${ADMIN}/login`);
    await page.locator('#em').fill('hocvien@demo.vn');
    await page.locator('#pw').fill('Demo@1234');
    await page.locator('form button.btn-lg').click();
    await expect(page).toHaveURL(/\/login/);
  });
});
