import { defineConfig } from '@playwright/test';

// Chạy trên dữ liệu mẫu vừa nạp (pnpm db:seed) với API, worker, web (3000) và admin (3001) đang chạy.
// Máy không có trình duyệt do Playwright tải thì đặt CHROMIUM_PATH tới tệp chạy của Chromium.
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: './global-setup.ts',
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:3000',
    locale: 'vi-VN',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
});
