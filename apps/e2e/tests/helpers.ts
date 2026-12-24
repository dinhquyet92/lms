import type { Page } from '@playwright/test';

export const WEB = process.env.E2E_WEB_URL ?? 'http://localhost:3000';
export const ADMIN = process.env.E2E_ADMIN_URL ?? 'http://localhost:3001';
export const PASSWORD = 'Demo@1234';

/** Gom lỗi JavaScript của trang để bài thử báo nếu có. */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
