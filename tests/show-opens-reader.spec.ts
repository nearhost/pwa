import { expect, test, type Page } from './test.js';
import { settled } from './answers.js';
import { envelope, fakeApi, type FakeApi } from './fake-api.js';
import { canvas, checkoutPlan, requests } from './fixtures.js';
import type { State } from '../src/lib/api/types.js';

// Showing a document from its request opens it in the reader: one tap from the link an agent gives.
// Decline and a failed answer stay on the request.

type Tree = NonNullable<State['documents']>[number];

/** The tree the core serves once Codex's request (requests.doc) is answered yes. */
const shownTree: Tree = {
  ID: 'T5',
  Server: 'local',
  Root: '/home/ecs/Code/shop/docs',
  Requester: 'codex',
  RootHandle: '',
  Docs: [{ Path: 'plans/checkout.md', Opened: '2026-11-27T12:00:00Z' }],
  Opened: '2026-11-27T12:00:00Z',
  Hidden: false,
};
const readerPath = '/files/d/T5/plans/checkout.md';

async function withRequest(page: Page, session = { opensLinks: false }): Promise<FakeApi> {
  const api = await fakeApi(page, {
    state: { ...canvas, approvals: [requests.doc('a3')] },
    session,
  });
  api.documents['/d/T5/plans/checkout.md'] = { markdown: checkoutPlan, title: 'checkout.md' };
  return api;
}

/** Answers the request as the core does on a yes: the tree is served, then the stream says so. */
function servesOnAnswer(api: FakeApi, tree: Tree | null = shownTree) {
  api.on('POST /api/v1/documents/requests/a3/answer', async () => {
    api.state.approvals = [];
    if (tree) api.state.documents = [tree];
    queueMicrotask(() => {
      void api.send(
        envelope(5, {
          kind: 'shown',
          shown: { origin: 'local', requester: 'codex', doc: 'plans/checkout.md' },
        }),
        envelope(6, { kind: 'ended', id: 'a3' }),
      );
    });
    return { status: 204 };
  });
}

async function openRequest(page: Page, api: FakeApi) {
  await page.goto('/');
  await page.goto('/approve/a3');
  await api.open();
  await expect(page.locator('main').getByRole('heading', { level: 1 })).toHaveText(
    'Show a document?',
  );
}

test('Show the document opens it in the reader, and Back skips the request', async ({ page }) => {
  const api = await withRequest(page);
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Show the document' }).click();
  await expect(page).toHaveURL(readerPath);
  await expect(page.locator('iframe[data-document]')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/');
});

test('Always allow opens it in the reader too', async ({ page }) => {
  const api = await withRequest(page);
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await page
    .locator('main')
    .getByRole('button', { name: 'Always allow Codex to show documents on leto' })
    .click();
  await expect(page).toHaveURL(readerPath);
  const sent = api.requests.filter((r) => r.path === '/api/v1/documents/requests/a3/answer');
  expect(sent.map((r) => r.body)).toEqual([{ answer: 'always' }]);
});

test('a document shown before opens in the reader', async ({ page }) => {
  const api = await withRequest(page);
  api.state.documents = [shownTree];
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Show the document' }).click();
  await expect(page).toHaveURL(readerPath);
});

test('Decline stays on the request', async ({ page }) => {
  const api = await withRequest(page);
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Decline' }).click();
  await expect(page.locator('main').getByRole('status')).toContainText(
    'Declined. Codex was told no.',
  );
  await expect(page).toHaveURL('/approve/a3');
});

test('a Show that fails stays on the request', async ({ page }) => {
  const api = await withRequest(page);
  api.on('POST /api/v1/documents/requests/a3/answer', () => ({
    status: 500,
    body: { error: 'x', title: 'the grant store is locked', status: 500 },
  }));
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Show the document' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('the grant store is locked');
  await expect(page).toHaveURL('/approve/a3');
});

test('when the document never shows up, the page says where it is', async ({ page }) => {
  await page.clock.install();
  const api = await withRequest(page);
  servesOnAnswer(api, null);
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Show the document' }).click();
  const status = page.locator('main').getByRole('status');
  await expect(status).toContainText('plans/checkout.md is shown in Files.');
  await page.clock.fastForward(5000);
  await expect(page.locator('main').getByRole('link', { name: 'Open Files' })).toHaveAttribute(
    'href',
    '/files',
  );
  await expect(page).toHaveURL('/approve/a3');
});

test('no opened banner over the document Show opened', async ({ page }) => {
  const api = await withRequest(page, { opensLinks: false });
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Show the document' }).click();
  await expect(page).toHaveURL(readerPath);
  await expect(page.locator('[data-opened-banner]')).toHaveCount(0);
});

test('a core that opens links itself leaves the request page where it is', async ({ page }) => {
  const api = await withRequest(page, { opensLinks: true });
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await page.locator('main').getByRole('button', { name: 'Show the document' }).click();
  await expect(page.locator('main').getByRole('status')).toContainText(
    'plans/checkout.md is shown in Files.',
  );
  // Give the state a moment to bring the tree, then check the page didn't move.
  await expect(page.locator('main').getByRole('status')).toBeFocused();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL('/approve/a3');
});
