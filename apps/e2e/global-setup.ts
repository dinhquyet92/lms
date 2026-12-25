import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { ADMIN, PASSWORD, WEB } from './tests/helpers';

// Đăng nhập mỗi tài khoản một lần, lưu phiên để các bài thử dùng lại.
// API giới hạn tần suất đăng nhập, đăng nhập lại ở từng bài thử sẽ bị chặn (429).
export const AUTH_DIR = '.auth';
export const authFile = (name: string) => `${AUTH_DIR}/${name}.json`;

export default async function globalSetup(config: FullConfig) {
  mkdirSync(AUTH_DIR, { recursive: true });
  const browser = await chromium.launch(config.projects[0].use.launchOptions);
  const accounts: Array<[string, 'web' | 'admin', string]> = [
    ['hocvien', 'web', 'hocvien@demo.vn'],
    ['admin', 'admin', 'admin@demo.vn'],
    ['ketoan', 'admin', 'ketoan@demo.vn'],
    ['quanly', 'admin', 'quanly@abc.vn'],
  ];
  for (const [name, app, email] of accounts) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    if (app === 'web') {
      await page.goto(`${WEB}/login`);
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[type=password]').fill(PASSWORD);
      await page.locator('form button.btn-lg').click();
      await page.waitForURL(`${WEB}/my-learning`);
    } else {
      await page.goto(`${ADMIN}/login`);
      await page.locator('#em').fill(email);
      await page.locator('#pw').fill(PASSWORD);
      await page.locator('form button.btn-lg').click();
      await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    }
    await ctx.storageState({ path: authFile(name) });
    await ctx.close();
  }
  await browser.close();
}
