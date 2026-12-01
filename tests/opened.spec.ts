import { expect, test, type Page } from './test.js';
import { envelope, fakeApi, type FakeApi } from './fake-api.js';
import { checkoutPlan, trees } from './fixtures.js';
import { session as makeSession } from '../src/lib/api/testing.js';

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

// The banner for what opens while the app is in front.
const banner = (page: Page) => page.locator('[data-opened-banner]');

async function startWithOne(page: Page) {
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: false },
  });
  api.documents['/d/T1/docs/plans/checkout.md'] = { markdown: checkoutPlan, title: 'checkout.md' };
  api.documents['/d/T2/docs/rate-limits.html'] = { html: '<!doctype html><title>r</title><p>hi' };
  await page.goto('/');
  await expect(opened(page).getByRole('listitem')).toHaveCount(1);
  return api;
}

async function openSecond(api: FakeApi, seq = 2) {
  api.state.documents = [...trees];
  await api.send(
    envelope(seq, {
      kind: 'shown',
      shown: { origin: 'build-box', requester: 'codex', doc: 'docs/rate-limits.html' },
    }),
  );
}

test('the banner says what opened, and the first load raises none', async ({ page }) => {
  const api = await startWithOne(page);
  await expect(banner(page)).toHaveCount(0);
  await openSecond(api);
  await expect(banner(page)).toContainText('Codex opened rate-limits.html.');
});

test('Open on the banner lands on the reader, and the banner is gone', async ({ page }) => {
  const api = await startWithOne(page);
  await openSecond(api);
  await banner(page).getByRole('link', { name: 'Open rate-limits.html' }).click();
  await expect(page).toHaveURL(/\/documents\/T2\/docs\/rate-limits\.html$/);
  await expect(banner(page)).toHaveCount(0);
});

test('Not now hides the banner and the list keeps the row', async ({ page }) => {
  const api = await startWithOne(page);
  await openSecond(api);
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .click();
  await expect(banner(page)).toHaveCount(0);
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
});

test('a reconnect that re-reads the same state raises no banner', async ({ page }) => {
  const api = await startWithOne(page);
  await api.send(envelope(2, { kind: 'shown' }));
  await page.waitForTimeout(300);
  await expect(banner(page)).toHaveCount(0);
});

test('no banner when the core opens links itself', async ({ page }) => {
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: true },
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await openSecond(api);
  await page.waitForTimeout(300);
  await expect(banner(page)).toHaveCount(0);
});

test('no banner on the reader of that same document', async ({ page }) => {
  const api = await startWithOne(page);
  await page.goto('/documents/T2/docs/rate-limits.html');
  await expect(page).toHaveURL(/\/documents\/T2\//);
  await openSecond(api);
  await page.waitForTimeout(300);
  await expect(banner(page)).toHaveCount(0);
});

test('an arrival before the session is known is shown once it says the core opens no links', async ({
  page,
}) => {
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: false },
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  api.on('GET /api/v1/session', async () => {
    await gate;
    return { body: makeSession({ opensLinks: false }) };
  });
  await page.goto('/');
  await api.open();
  await expect.poll(() => api.requests.some((r) => r.path === '/api/v1/state')).toBe(true);
  await page.waitForTimeout(200);
  await openSecond(api);
  await page.waitForTimeout(300);
  await expect(banner(page)).toHaveCount(0);
  release();
  await expect(banner(page)).toContainText('Codex opened rate-limits.html.');
});

test('an arrival while the core opens links itself is dropped, not shown if that changes', async ({
  page,
}) => {
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: true },
  });
  await page.goto('/');
  await api.open();
  await openSecond(api);
  await expect.poll(() => api.requests.filter((r) => r.path === '/api/v1/state').length).toBe(2);
  api.on('GET /api/v1/session', () => ({ body: makeSession({ opensLinks: false }) }));
  await api.send(envelope(3, { kind: 'config' }));
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
  await expect(banner(page)).toHaveCount(0);
});

test('a document opened while it is being read raises no banner on going back', async ({
  page,
}) => {
  const api = await startWithOne(page);
  await page.goto('/documents/T2/docs/rate-limits.html');
  await api.open();
  await openSecond(api);
  await expect.poll(() => api.requests.filter((r) => r.path === '/api/v1/state').length).toBe(2);
  await page.getByRole('link', { name: 'Nearhost' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
  await expect(banner(page)).toHaveCount(0);
});
