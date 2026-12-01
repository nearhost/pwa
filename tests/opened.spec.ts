import { expect, test, type Page } from './test.js';
import { fakeApi } from './fake-api.js';
import { checkoutPlan, trees } from './fixtures.js';

// The overview's "Opened" list: what the core opened for the person when it opens nothing in a
// browser of its own.
const opened = (page: Page) => page.getByRole('region', { name: 'Opened' });

async function withTrees(page: Page, opensLinks: boolean) {
  const api = await fakeApi(page, { state: { documents: trees }, session: { opensLinks } });
  api.documents['/d/T1/docs/plans/checkout.md'] = { markdown: checkoutPlan, title: 'checkout.md' };
  return api;
}

test('lists each tree’s newest document, newest first, when the core opens no links', async ({
  page,
}) => {
  await withTrees(page, false);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: 'Opened' })).toBeVisible();
  const rows = opened(page).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('rate-limits.html');
  await expect(rows.nth(0)).toContainText('Codex · build-box');
  await expect(rows.nth(1)).toContainText('checkout.md');
  await expect(rows.nth(1)).toContainText('Claude Code · leto');
});

test('Open goes to the reader', async ({ page }) => {
  await withTrees(page, false);
  await page.goto('/');
  await opened(page).getByRole('listitem').nth(1).getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/documents\/T1\/docs\/plans\/checkout\.md$/);
});

test('Dismiss removes the row, and it stays gone after a reload', async ({ page }) => {
  await withTrees(page, false);
  await page.goto('/');
  await opened(page).getByRole('listitem').nth(0).getByRole('button', { name: 'Dismiss' }).click();
  await expect(opened(page).getByRole('listitem')).toHaveCount(1);
  await expect(opened(page)).not.toContainText('rate-limits.html');
  await page.reload();
  await expect(opened(page).getByRole('listitem')).toHaveCount(1);
  await expect(opened(page)).not.toContainText('rate-limits.html');
});

test('shows nothing when the core opens links itself', async ({ page }) => {
  await withTrees(page, true);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Opened' })).toHaveCount(0);
});
