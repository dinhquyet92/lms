import { expect, test } from '@playwright/test';
import { authFile } from '../global-setup';
import { ADMIN, collectPageErrors } from './helpers';

const PAGES = [
  '', 'courses', 'orders', 'bank', 'bundles', 'coupons', 'invoices', 'lti', 'mailbox', 'media', 'privacy',
  'projects', 'qa', 'reconciliation', 'reports', 'reviews', 'system', 'users', 'xapi', 'audit', 'library',
];

test.describe('Back-office: quản trị', () => {
  test.use({ storageState: authFile('admin') });

  test('quản trị mở được mọi trang, không lỗi JavaScript, không hiện giá trị hỏng', async ({ page }) => {
    const errors = collectPageErrors(page);
    for (const p of PAGES) {
      const res = await page.goto(`${ADMIN}/${p}`);
      expect(res?.status(), p).toBe(200);
      const text = await page.locator('body').innerText();
      expect(text.length, `${p} trống`).toBeGreaterThan(100);
      expect(text, `${p} lộ giá trị hỏng`).not.toMatch(/\bundefined\b|\bNaN\b|\[object Object\]|Application error/);
    }
    expect(errors).toEqual([]);
  });

  test('danh sách khóa học có khóa mẫu và mở được trình soạn', async ({ page }) => {
    await page.goto(`${ADMIN}/courses`);
    await page.getByText('Lập trình NestJS thực chiến').first().click();
    await expect(page).toHaveURL(/\/courses\/.+/);
    await expect(page.getByText(/Phiên đăng nhập và phân quyền/).first()).toBeVisible();
  });
});

test.describe('Back-office: kế toán', () => {
  test.use({ storageState: authFile('ketoan') });

  test('thấy đơn hàng, không thấy người dùng', async ({ page }) => {
    await page.goto(`${ADMIN}/`);
    await expect(page.getByRole('link', { name: /Đơn hàng/ }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Người dùng/ })).toHaveCount(0);
    const r = await page.goto(`${ADMIN}/users`);
    const body = await page.locator('body').innerText();
    expect(r?.status() !== 200 || /không có quyền|không được phép|403/i.test(body) || !/hocvien@demo\.vn/.test(body)).toBe(true);
  });
});

test.describe('Back-office: quản lý đơn vị', () => {
  test.use({ storageState: authFile('quanly') });

  test('chỉ thấy dự án của đơn vị mình', async ({ page }) => {
    await page.goto(`${ADMIN}/`);
    await expect(page.getByRole('link', { name: /Dự án/ }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Đơn hàng/ })).toHaveCount(0);
  });
});
