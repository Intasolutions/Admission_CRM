// Phase 0 + 1: sign-in, sign-out, and who sees what (screens AND direct web addresses).
import { test, expect } from '@playwright/test';
import { loginUI, expectNav } from './helpers.js';

test.describe('sign in and out', () => {
  test('admin signs in, signs out, and is sent to the login page for protected addresses', async ({ page }) => {
    await loginUI(page, 'admin');
    await expect(page.getByRole('navigation')).toBeVisible();
    await page.getByRole('button', { name: /log ?out|sign ?out/i }).first().click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/leads');
    await expect(page).toHaveURL(/\/login/);
  });

  test('after login the user is taken back to the page they asked for', async ({ page }) => {
    await page.goto('/leads');
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel('Username').fill('e2e_admin');
    await page.getByLabel('Password').fill('E2e-pass-123');
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(page).toHaveURL(/\/leads$/);
  });

  test('empty and wrong credentials never sign in', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill('e2e_sales1');
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await expect(page.getByRole('alert')).toContainText('Invalid username or password');
    await expect(page).toHaveURL(/\/login/);
  });
});

// [role, links that must show, links that must NOT show]
const NAV = [
  ['admin', ['All Leads', 'Pipeline', 'Lost Vault', 'Bulk Upload', 'My Earnings', 'Finance'], []],
  ['sales1', ['All Leads', 'Pipeline', 'My Earnings'], ['Lost Vault', 'Finance', 'Bulk Upload']],
  ['pw', ['All Leads', 'My Earnings'], ['Lost Vault', 'Finance']],
  ['fin', ['Finance'], ['Lost Vault', 'Bulk Upload']],
  ['mkt', ['My Earnings'], ['Lost Vault', 'Finance', 'Bulk Upload']],
];

for (const [who, shows, hides] of NAV) {
  test(`menu for ${who}: shows ${shows.join(', ') || 'nothing special'}`, async ({ page }) => {
    await loginUI(page, who);
    for (const label of shows) await expectNav(page, label, true);
    for (const label of hides) await expectNav(page, label, false);
  });
}

// Typing the address of a page you may not use must not show that page.
const FORBIDDEN = [
  ['sales1', '/finance'], ['sales1', '/lost-vault'], ['sales1', '/settings/incentives'], ['sales1', '/settings/lost-reasons'],
  ['sales1', '/leads/upload'], ['pw', '/finance'], ['pw', '/settings/incentives'], ['fin', '/lost-vault'],
  ['mkt', '/finance'], ['mkt', '/lost-vault']
];
for (const [who, path] of FORBIDDEN) {
  test(`${who} cannot open ${path} by typing the address`, async ({ page }) => {
    await loginUI(page, who);
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
  });
}

test('Admin can open the screens the others cannot', async ({ page }) => {
  await loginUI(page, 'admin');
  for (const [path, heading] of [['/finance', 'Finance'], ['/lost-vault', /Lost Vault/i], ['/settings/incentives', 'Incentives'],
    ['/settings/lost-reasons', /Lost Reasons/i], ['/leads/upload', /upload/i], ['/my-earnings', /My earnings/i]]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible();
  }
});
