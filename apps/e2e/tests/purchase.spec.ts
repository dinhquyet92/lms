import { expect, test } from '@playwright/test';
import { authFile } from '../global-setup';
import { ADMIN } from './helpers';

// Bài này ghi dữ liệu (tạo đơn): chạy trên dữ liệu mẫu vừa nạp, chạy lại thì khóa đã thuộc về học viên.
test.describe.serial('Mua khóa qua cổng VNPay giả lập', () => {
  let orderCode = '';

  test.use({ storageState: authFile('hocvien') });

  test('học viên mua khóa SQL, thanh toán, vào học', async ({ page }) => {
    await page.goto('/courses/phan-tich-du-lieu-voi-sql');
    await page.getByRole('link', { name: /Mua khóa học/ }).or(page.getByRole('button', { name: /Mua khóa học/ })).first().click();
    await page.waitForURL('**/checkout/**');
    await page.getByRole('button', { name: /Thanh toán 790\.000/ }).click();

    await page.waitForURL('**/mock-vnpay**');
    await page.getByRole('button', { name: 'Thanh toán', exact: true }).click();
    await page.waitForURL('**/orders/**');
    orderCode = new URL(page.url()).pathname.split('/').pop()!;
    await expect(page.getByText('Thanh toán thành công')).toBeVisible({ timeout: 20_000 });

    // Quyền học được cấp ngay sau khi đơn PAID (worker xử lý sự kiện), nên thử lại vài giây.
    await expect(async () => {
      await page.goto('/my-learning');
      await expect(page.getByText('Phân tích dữ liệu với SQL').first()).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await page.goto('/learn/phan-tich-du-lieu-voi-sql');
    await expect(page.getByText(/Mua khóa học/)).toHaveCount(0);
  });

  test('kế toán thấy đơn đã thanh toán trong back-office', async ({ browser }) => {
    expect(orderCode).not.toBe('');
    const page = await (await browser.newContext({ storageState: authFile('ketoan') })).newPage();
    await page.goto(`${ADMIN}/orders?q=${orderCode}`);
    await expect(page.getByText(orderCode).first()).toBeVisible();
  });
});
