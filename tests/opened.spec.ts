import { expect, test, type Page } from './test.js';
import { sizes, schemes } from './sizes.js';
import { envelope, fakeApi, type FakeApi } from './fake-api.js';
import { checkoutPlan, heroes, trees } from './fixtures.js';
import { session as makeSession } from '../src/lib/api/testing.js';
import type { State } from '../src/lib/api/types.js';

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

test('who opened something and where are apart, whichever way their letters go', async ({
  page,
}) => {
  await fakeApi(page, {
    state: { documents: [{ ...trees[0], Requester: 'עיצוב 2' }] },
    session: { opensLinks: false },
  });
  await page.goto('/');
  const row = opened(page).getByRole('listitem');
  await expect(row.locator('.detail bdi')).toHaveText(['עיצוב 2', 'build-box', /\d/]);
  await expect(row.locator('.detail')).toHaveText(/^עיצוב 2 · build-box · \d/);
});

test('Open goes to the reader', async ({ page }) => {
  await withTrees(page, false);
  await page.goto('/');
  await opened(page)
    .getByRole('listitem')
    .nth(1)
    .getByRole('link', { name: 'Open checkout.md' })
    .click();
  await expect(page).toHaveURL(/\/files\/d\/T1\/docs\/plans\/checkout\.md$/);
});

test('Dismiss removes the row, and it stays gone after a reload', async ({ page }) => {
  await withTrees(page, false);
  await page.goto('/');
  await opened(page)
    .getByRole('listitem')
    .nth(0)
    .getByRole('button', { name: 'Dismiss rate-limits.html' })
    .click();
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

// The app opens its event stream only once its first state read has answered, so a test that sends
// on the stream waits for the stream first, and one that asserts "no banner" waits for the read
// that could have raised one: a count of the state answers the page has received, from a baseline.
function watchReads(page: Page) {
  let answered = 0;
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/api/v1/state') answered++;
  });
  return {
    count: () => answered,
    /** Until a state read after `before` has been answered and the page has rendered with it. */
    async after(before: number) {
      await expect.poll(() => answered, { timeout: 10_000 }).toBeGreaterThan(before);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    },
  };
}

const streamUp = (api: FakeApi, streams = 1) =>
  expect.poll(() => api.streams(), { timeout: 10_000 }).toBeGreaterThanOrEqual(streams);

async function startWithOne(page: Page) {
  const reads = watchReads(page);
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: false },
  });
  api.documents['/d/T1/docs/plans/checkout.md'] = { markdown: checkoutPlan, title: 'checkout.md' };
  api.documents['/d/T2/docs/rate-limits.html'] = { html: '<!doctype html><title>r</title><p>hi' };
  await page.goto('/');
  await expect(opened(page).getByRole('listitem')).toHaveCount(1);
  await streamUp(api);
  return { api, reads };
}

// The second document opens: the state has it and the stream says so. Returns the read count from
// before, for `reads.after`.
async function openSecond(api: FakeApi, reads: ReturnType<typeof watchReads>, seq = 2) {
  const before = reads.count();
  api.state.documents = [...trees];
  await api.send(
    envelope(seq, {
      kind: 'shown',
      shown: { origin: 'build-box', requester: 'codex', doc: 'docs/rate-limits.html' },
    }),
  );
  return before;
}

test('the banner says what opened, and the first load raises none', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  await expect(banner(page)).toHaveCount(0);
  await openSecond(api, reads);
  await expect(banner(page)).toContainText('Codex opened rate-limits.html.');
});

test('Open on the banner lands on the reader, and the banner is gone', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  await openSecond(api, reads);
  await banner(page).getByRole('link', { name: 'Open rate-limits.html' }).click();
  await expect(page).toHaveURL(/\/files\/d\/T2\/docs\/rate-limits\.html$/);
  await expect(banner(page)).toHaveCount(0);
});

test('Not now hides the banner and the list keeps the row', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  await openSecond(api, reads);
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .click();
  await expect(banner(page)).toHaveCount(0);
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
});

test('Dismiss on the same row in the list clears the banner too', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  await openSecond(api, reads);
  await expect(banner(page)).toContainText('Codex opened rate-limits.html.');
  await opened(page).getByRole('button', { name: 'Dismiss rate-limits.html' }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(opened(page).getByRole('listitem')).toHaveCount(1);
  await expect(opened(page)).not.toContainText('rate-limits.html');
});

test('a reconnect that re-reads the same state raises no banner', async ({ page }) => {
  const { api } = await startWithOne(page);
  await api.drop();
  // The new stream opens only after the state read of the reconnect.
  await streamUp(api, 2);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(banner(page)).toHaveCount(0);
  await expect(opened(page).getByRole('listitem')).toHaveCount(1);
});

test('a document opened while the stream was down is bannered on reconnect', async ({ page }) => {
  const { api } = await startWithOne(page);
  await api.drop();
  api.state.documents = [...trees];
  await streamUp(api, 2);
  await expect(banner(page)).toContainText('Codex opened rate-limits.html.');
});

test('no banner when the core opens links itself', async ({ page }) => {
  const reads = watchReads(page);
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: true },
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await streamUp(api);
  const before = await openSecond(api, reads);
  await reads.after(before);
  await expect(banner(page)).toHaveCount(0);
});

test('no banner on the reader of that same document', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  await page.goto('/files/d/T2/docs/rate-limits.html');
  await expect(page).toHaveURL(/\/files\/d\/T2\//);
  await streamUp(api);
  const before = await openSecond(api, reads);
  await reads.after(before);
  await expect(banner(page)).toHaveCount(0);
});

test('an arrival before the session is known is shown once it says the core opens no links', async ({
  page,
}) => {
  const reads = watchReads(page);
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
  await streamUp(api);
  const before = await openSecond(api, reads);
  await reads.after(before);
  await expect(banner(page)).toHaveCount(0);
  release();
  await expect(banner(page)).toContainText('Codex opened rate-limits.html.');
});

test('an arrival while the core opens links itself is dropped, not shown if that changes', async ({
  page,
}) => {
  const reads = watchReads(page);
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: true },
  });
  await page.goto('/');
  await streamUp(api);
  const before = await openSecond(api, reads);
  await reads.after(before);
  api.on('GET /api/v1/session', () => ({ body: makeSession({ opensLinks: false }) }));
  await api.send(envelope(3, { kind: 'config' }));
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
  await expect(banner(page)).toHaveCount(0);
});

test('a document opened while it is being read raises no banner on going back', async ({
  page,
}) => {
  const { api, reads } = await startWithOne(page);
  await page.goto('/files/d/T2/docs/rate-limits.html');
  await streamUp(api);
  const before = await openSecond(api, reads);
  await reads.after(before);
  await page.getByRole('link', { name: 'Nearhost' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
  await expect(banner(page)).toHaveCount(0);
});

// Passthroughs: an agent asked for a port preview, which the core's network address reaches.
type Pass = NonNullable<State['passthroughs']>[number];
const passthrough = (over: Partial<Pass> = {}): Pass => ({
  ID: 'P1',
  Server: 'build-box',
  Requester: 'claude-code',
  Session: '',
  Label: 'Storybook',
  Remote: 6006,
  Local: 40001,
  Opened: '2026-11-27T13:00:00Z',
  NetworkURL: 'https://storybook.lab.example.dev',
  ...over,
});

test('a passthrough is a row that opens its network address in the browser', async ({ page }) => {
  await fakeApi(page, { state: { passthroughs: [passthrough()] }, session: { opensLinks: false } });
  await page.goto('/');
  const row = opened(page).getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Storybook');
  await expect(row).toContainText('Claude Code · build-box');
  const link = row.getByRole('link', { name: 'Open Storybook in browser' });
  await expect(link).toHaveText('Open in browser');
  await expect(link).toHaveAttribute('href', 'https://storybook.lab.example.dev');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
});

test('a passthrough with no network address shows nothing', async ({ page }) => {
  await fakeApi(page, {
    state: { passthroughs: [passthrough({ NetworkURL: '' })] },
    session: { opensLinks: false },
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Opened' })).toHaveCount(0);
});

test('Dismiss hides a passthrough’s row', async ({ page }) => {
  await fakeApi(page, { state: { passthroughs: [passthrough()] }, session: { opensLinks: false } });
  await page.goto('/');
  await opened(page).getByRole('button', { name: 'Dismiss Storybook' }).click();
  await expect(opened(page).getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Opened' })).toBeFocused();
});

test('a passthrough opening while the app is in front raises the banner', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  const before = reads.count();
  api.state.passthroughs = [passthrough()];
  await api.send(
    envelope(2, {
      kind: 'opened',
      opened: {
        ID: 'P1',
        Origin: 'build-box',
        Requester: 'claude-code',
        Session: '',
        Label: 'Storybook',
        Remote: 6006,
        Local: 40001,
        Opened: '2026-11-27T13:00:00Z',
        NetworkURL: 'https://storybook.lab.example.dev',
      },
    }),
  );
  await reads.after(before);
  await expect(banner(page)).toContainText('Claude Code opened Storybook on build-box.');
  const link = banner(page).getByRole('link', { name: 'Open Storybook in browser' });
  await expect(link).toHaveAttribute('href', 'https://storybook.lab.example.dev');
  await expect(link).toHaveAttribute('target', '_blank');
  await banner(page).getByRole('button', { name: 'Not now, Storybook' }).click();
  await expect(banner(page)).toHaveCount(0);
});

// What a passthrough envelope carries, from the state's passthrough.
const openedEnvelope = (p: Pass) =>
  envelope(2, {
    kind: 'opened',
    opened: {
      ID: p.ID,
      Origin: p.Server,
      Requester: p.Requester,
      Session: p.Session,
      Label: p.Label,
      Remote: p.Remote,
      Local: p.Local,
      Opened: p.Opened,
      NetworkURL: p.NetworkURL,
    },
  });

async function bannerForPassthrough(page: Page, over: Partial<Pass> = {}) {
  const { api, reads } = await startWithOne(page);
  const p = passthrough(over);
  const before = reads.count();
  api.state.passthroughs = [p];
  await api.send(openedEnvelope(p));
  await reads.after(before);
  await expect(banner(page)).toBeVisible();
  return { api, reads };
}

test('an unlabelled passthrough reads as port 6006 in the banner sentence', async ({ page }) => {
  await bannerForPassthrough(page, { Label: '', Server: 'local' });
  await expect(banner(page)).toContainText('Claude Code opened port 6006 on leto.');
});

test('the banner goes when its passthrough is closed', async ({ page }) => {
  const { api, reads } = await bannerForPassthrough(page);
  const before = reads.count();
  api.state.passthroughs = [];
  await api.send(envelope(3, { kind: 'config' }));
  await reads.after(before);
  await expect(banner(page)).toHaveCount(0);
});

test('the banner’s link follows its passthrough’s new address', async ({ page }) => {
  const { api, reads } = await bannerForPassthrough(page);
  const before = reads.count();
  api.state.passthroughs = [passthrough({ NetworkURL: 'https://moved.lab.example.dev' })];
  await api.send(envelope(3, { kind: 'config' }));
  await reads.after(before);
  await expect(
    banner(page).getByRole('link', { name: 'Open Storybook in browser' }),
  ).toHaveAttribute('href', 'https://moved.lab.example.dev');
});

test('the banner goes when its passthrough loses its network address', async ({ page }) => {
  const { api, reads } = await bannerForPassthrough(page);
  const before = reads.count();
  api.state.passthroughs = [passthrough({ NetworkURL: '' })];
  await api.send(envelope(3, { kind: 'config' }));
  await reads.after(before);
  await expect(banner(page)).toHaveCount(0);
});

test('an old passthrough is still listed beside more than five documents', async ({ page }) => {
  const many = Array.from({ length: 6 }, (_, i) => ({
    ...trees[1]!,
    ID: `M${i}`,
    Docs: [{ Path: `d${i}.md`, Opened: `2026-11-27T1${i}:00:00Z` }],
    Opened: `2026-11-27T1${i}:00:00Z`,
  }));
  await fakeApi(page, {
    state: { documents: many, passthroughs: [passthrough({ Opened: '2026-11-20T10:00:00Z' })] },
    session: { opensLinks: false },
  });
  await page.goto('/');
  await expect(opened(page).getByRole('listitem')).toHaveCount(6);
  await expect(opened(page).getByRole('link', { name: 'Open Storybook in browser' })).toBeVisible();
  await expect(opened(page).getByRole('link', { name: 'All files' })).toBeVisible();
});

// Focus after Dismiss, Not now and Open.
test('after Dismiss, focus goes to the next row’s link, then the previous row’s, then the heading', async ({
  page,
}) => {
  await withTrees(page, false);
  await page.goto('/');
  const rows = opened(page).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await rows.nth(0).getByRole('button', { name: 'Dismiss rate-limits.html' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).getByRole('link', { name: 'Open checkout.md' })).toBeFocused();
  await rows.nth(0).getByRole('button', { name: 'Dismiss checkout.md' }).click();
  await expect(opened(page)).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 2, name: 'Opened' })).toBeFocused();
});

test('after Dismiss on the last row, focus goes to the previous row’s link', async ({ page }) => {
  await withTrees(page, false);
  await page.goto('/');
  const rows = opened(page).getByRole('listitem');
  await rows.nth(1).getByRole('button', { name: 'Dismiss checkout.md' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).getByRole('link', { name: 'Open rate-limits.html' })).toBeFocused();
});

test('after Not now, focus returns to where it was; if the banner never took it, it stays', async ({
  page,
}) => {
  const { api, reads } = await startWithOne(page);
  const anchor = page.getByRole('link', { name: 'Open checkout.md' });
  await anchor.focus();
  await openSecond(api, reads);
  await expect(banner(page)).toBeVisible();
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .focus();
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .press('Enter');
  await expect(banner(page)).toHaveCount(0);
  await expect(anchor).toBeFocused();
});

test('after Not now with the banner never focused, focus stays where it is', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  await openSecond(api, reads);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // Activated without focusing it.
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .evaluate((b: HTMLElement) => b.click());
  await expect(banner(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});

test('a banner that never took focus does not send it to where an earlier banner found it', async ({
  page,
}) => {
  const { api, reads } = await startWithOne(page);
  const anchor = page.getByRole('link', { name: 'Open checkout.md' });
  await anchor.focus();
  await openSecond(api, reads);
  await expect(banner(page)).toBeVisible();
  // The first banner takes focus from the anchor, then goes by another route (Dismiss in the list).
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .focus();
  await opened(page).getByRole('button', { name: 'Dismiss rate-limits.html' }).click();
  await expect(banner(page)).toHaveCount(0);
  // A second banner arrives and is closed without ever taking focus.
  const again = reads.count();
  api.state.passthroughs = [passthrough()];
  await api.send(
    envelope(3, {
      kind: 'opened',
      opened: {
        ID: 'P1',
        Origin: 'build-box',
        Requester: 'claude-code',
        Session: '',
        Label: 'Storybook',
        Remote: 6006,
        Local: 40001,
        Opened: '2026-11-27T13:00:00Z',
        NetworkURL: 'https://storybook.lab.example.dev',
      },
    }),
  );
  await reads.after(again);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await banner(page)
    .getByRole('button', { name: /Not now/ })
    .evaluate((b: HTMLElement) => b.click());
  await expect(banner(page)).toHaveCount(0);
  await expect(anchor).not.toBeFocused();
});

test('after Open on the banner, focus returns to where it was', async ({ page }) => {
  const { api, reads } = await startWithOne(page);
  const anchor = page.getByRole('link', { name: 'Open checkout.md' });
  await anchor.focus();
  await openSecond(api, reads);
  await expect(banner(page)).toBeVisible();
  const open = banner(page).getByRole('link', { name: 'Open rate-limits.html' });
  await open.focus();
  await open.press('Enter');
  await expect(page).toHaveURL(/\/files\/d\/T2\//);
  await expect(banner(page)).toHaveCount(0);
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-opened-banner]'))).toBe(
    false,
  );
});

test('a session without opensLinks (an older core) shows no list and no banner', async ({
  page,
}) => {
  const reads = watchReads(page);
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: undefined },
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await streamUp(api);
  await expect(page.getByRole('heading', { name: 'Opened' })).toHaveCount(0);
  const before = await openSecond(api, reads);
  await reads.after(before);
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Opened' })).toHaveCount(0);
});

test('old dismissals are pruned once the state loads, keeping those still in the state', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('nearhost.dismissedOpened.T9', '2026-01-01T00:00:00Z');
    localStorage.setItem('nearhost.dismissedOpened.T2', '2026-01-01T00:00:00Z');
  });
  await withTrees(page, false);
  await page.goto('/');
  await expect(opened(page).getByRole('listitem')).toHaveCount(2);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('nearhost.dismissedOpened.T9')))
    .toBeNull();
  expect(
    await page.evaluate(() => localStorage.getItem('nearhost.dismissedOpened.T2')),
  ).not.toBeNull();
});

// Collections: images, video and audio an agent showed.
type Collection = NonNullable<State['media']>[number];

async function showHeroes(api: FakeApi, seq: number, over: Partial<Collection> = {}) {
  const c: Collection = { ...heroes, ...over };
  api.state.media = [c];
  const titled = c.Title !== '';
  await api.send(
    envelope(seq, {
      kind: 'shown',
      shown: {
        origin: 'local',
        requester: 'claude-code',
        doc: titled ? c.Title : 'hero-linen.jpg and 5 more',
        media: { id: c.ID, files: c.Files.length, titled },
      },
    }),
  );
}

test('a collection is a row that opens its page, and Dismiss hides it until it is shown again', async ({
  page,
}) => {
  const api = await fakeApi(page, {
    state: { media: [heroes], documents: [trees[1]!] },
    session: { opensLinks: false },
  });
  await page.goto('/');
  const rows = opened(page).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Homepage hero options');
  await expect(rows.nth(0)).toContainText('Claude Code · leto');
  await expect(
    rows.nth(0).getByRole('link', { name: 'Open Homepage hero options' }),
  ).toHaveAttribute('href', '/files/m/C1');
  await rows.nth(0).getByRole('button', { name: 'Dismiss Homepage hero options' }).click();
  await expect(rows).toHaveCount(1);
  // Dismissed on this device: a reload, which prunes what the core no longer has, keeps it so.
  await page.reload();
  await expect(rows).toHaveCount(1);
  await streamUp(api);
  await showHeroes(api, 2, { Opened: '2026-11-27T14:21:00Z' });
  await expect(rows).toHaveCount(2);
});

test('the banner says how many files a titled collection has, and Open goes to it', async ({
  page,
}) => {
  const { api } = await startWithOne(page);
  await showHeroes(api, 2);
  await expect(banner(page).locator('p')).toHaveText(
    'Claude Code opened Homepage hero options, 6 files.',
  );
  await banner(page).getByRole('link', { name: 'Open Homepage hero options' }).click();
  await expect(page).toHaveURL(/\/files\/m\/C1$/);
  await expect(banner(page)).toHaveCount(0);
});

test('the banner names an untitled collection by its first file, with no count', async ({
  page,
}) => {
  const { api } = await startWithOne(page);
  await showHeroes(api, 2, { Title: '' });
  await expect(banner(page).locator('p')).toHaveText(
    'Claude Code opened hero-linen.jpg and 5 more.',
  );
});

test('no banner for a collection when the core opens links itself', async ({ page }) => {
  const reads = watchReads(page);
  const api = await fakeApi(page, {
    state: { documents: [trees[1]!] },
    session: { opensLinks: true },
  });
  await page.goto('/files');
  await streamUp(api);
  const before = reads.count();
  await showHeroes(api, 2);
  await reads.after(before);
  await expect(page.getByRole('heading', { level: 2, name: heroes.Title })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
});

test('no banner on the page of that same collection', async ({ page }) => {
  const reads = watchReads(page);
  const api = await fakeApi(page, {
    state: { media: [heroes], documents: [] },
    session: { opensLinks: false },
  });
  await page.goto('/files/m/C1');
  await streamUp(api);
  const before = reads.count();
  await showHeroes(api, 2, { Opened: '2026-11-27T14:21:00Z' });
  await reads.after(before);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Homepage hero options');
  await expect(banner(page)).toHaveCount(0);
});

test('a collection shown again while its banner is up leaves focus on the banner', async ({
  page,
}) => {
  const { api, reads } = await startWithOne(page);
  await showHeroes(api, 2);
  const later = banner(page).getByRole('button', { name: 'Not now, Homepage hero options' });
  await later.focus();
  const before = reads.count();
  await showHeroes(api, 3, { Opened: '2026-11-27T14:20:01Z' });
  await reads.after(before);
  await expect(later).toBeFocused();
});

test('more than five files of either kind lead to the list of all', async ({ page }) => {
  const media = Array.from({ length: 5 }, (_, i) => ({ ...heroes, ID: `C${i}` }));
  await fakeApi(page, {
    state: { media, documents: [trees[1]!] },
    session: { opensLinks: false },
  });
  await page.goto('/');
  await expect(opened(page).getByRole('listitem')).toHaveCount(5);
  await expect(opened(page).getByRole('link', { name: 'All files' })).toBeVisible();
});

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`opened at ${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('the list and banner are visible, do not overflow, and have 44px buttons', async ({
        page,
      }) => {
        const { api, reads } = await startWithOne(page);
        await openSecond(api, reads);
        await expect(banner(page)).toBeVisible();
        await expect(opened(page)).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        const controls = page
          .locator('[data-opened-banner] a, [data-opened-banner] button')
          .or(opened(page).locator('a, button'));
        const boxes = await controls.evaluateAll((els) =>
          els.map((e) => e.getBoundingClientRect().height),
        );
        expect(boxes.length).toBeGreaterThan(0);
        for (const h of boxes) expect(h).toBeGreaterThanOrEqual(44);
      });
    });
  }
}
