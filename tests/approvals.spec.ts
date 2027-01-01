import { expect, test, type Page } from './test.js';
import { settled } from './answers.js';
import { envelope, fakeApi, type FakeApi } from './fake-api.js';
import { canvas, project, requests, trees } from './fixtures.js';
import { schemes, sizes } from './sizes.js';
import type { State } from '../src/lib/api/types.js';

// Each kind of request that waits, answered from the overview's list and from the link the core
// and agents hand out: the buttons are off until the core answers, the answer is sent once with
// the body the core takes, and the page says what was done.
const kinds = [
  {
    name: 'a proposal to add a project, declined',
    state: { approvals: [requests.proposal('a1')] },
    item: /An agent wants to add billing on leto/,
    path: '/approve/a1',
    heading: 'Add billing to Nearhost?',
    shows: ['/home/ecs/Code/billing', 'port 8000'],
    route: 'POST /api/v1/proposals/a1/decline',
    button: 'Decline',
    body: { reason: '' },
    done: 'Declined. The agent was told no.',
  },
  {
    name: 'a passthrough request',
    state: { approvals: [requests.pass('a2')] },
    item: /Claude Code on build-box wants to open port 5173/,
    path: '/approve/a2',
    heading: 'Open port 5173?',
    shows: ['Claude Code on build-box wants to open port 5173 on leto (vite).'],
    route: 'POST /api/v1/passthroughs/requests/a2/answer',
    button: 'Open port 5173',
    body: { answer: 'yes' },
    done: 'Port 5173 is open on leto.',
  },
  {
    name: 'a passthrough request, always allowed',
    state: { approvals: [requests.pass('a2')] },
    item: /Claude Code on build-box wants to open port 5173/,
    path: '/approve/a2',
    heading: 'Open port 5173?',
    shows: ['Always allow lets Claude Code on build-box open more ports without asking.'],
    route: 'POST /api/v1/passthroughs/requests/a2/answer',
    button: 'Always allow Claude Code to open ports on build-box',
    body: { answer: 'always' },
    done: 'Port 5173 is open on leto. Claude Code on build-box can open more without asking.',
  },
  {
    name: 'a document request',
    state: { approvals: [requests.doc('a3')] },
    item: /Codex on leto wants to show checkout\.md/,
    path: '/approve/a3',
    heading: 'Show a document?',
    shows: ['plans/checkout.md', '/home/ecs/Code/shop/docs'],
    route: 'POST /api/v1/documents/requests/a3/answer',
    button: 'Decline',
    body: { answer: 'no' },
    done: 'Declined. Codex was told no.',
  },
  {
    name: 'a media request, declined',
    state: { approvals: [requests.media('a5')] },
    item: /Claude Code on leto wants to show Homepage hero options/,
    path: '/approve/a5',
    heading: 'Show 6 files?',
    shows: [
      'Claude Code on leto wants to show Homepage hero options.',
      'In /Users/ecs/Code/storefront/public',
      'Nearhost will serve these 6 files and nothing else in the folder.',
    ],
    route: 'POST /api/v1/media/requests/a5/answer',
    button: 'Decline',
    body: { answer: 'no' },
    done: 'Declined. Claude Code was told no.',
  },
  {
    name: "a project's change",
    state: {
      projects: {
        ...canvas.projects,
        storefront: project('running', { Pending: requests.change }),
      },
    },
    item: /storefront’s \.nearhostrc asks for 2 changes that need approval/,
    path: '/change/storefront',
    heading: 'Change to storefront',
    shows: ['shop.com on port 80', 'a real domain', 'shop.com → port 80'],
    route: 'POST /api/v1/projects/storefront/change/accept',
    button: 'Approve the change',
    body: { sha: 'abc123' },
    done: 'Approved what .nearhostrc asks for.',
  },
] as const;

type Kind = (typeof kinds)[number];

/** Answers kind's route only once released, so the test sees the buttons while it waits. */
function hold(api: FakeApi, route: string) {
  let release: (() => void) | undefined;
  // As the core's: an answer to a media request names the collection, none for a No.
  const said = route.includes('/media/') ? { body: { collection: '' } } : { status: 204 };
  api.on(route, () => new Promise((resolve) => (release = () => resolve(said))));
  return async () => {
    await expect.poll(() => release !== undefined).toBe(true);
    release!();
  };
}

async function answer(page: Page, api: FakeApi, kind: Kind) {
  const main = page.locator('main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText(kind.heading);
  for (const text of kind.shows) await expect(main).toContainText(text);
  const release = hold(api, kind.route);
  const buttons = main.locator('[data-answers] button');
  await settled(page);
  await main.getByRole('button', { name: kind.button }).click();
  // Every answer is off while one is on its way, and the page says it is sending.
  for (const b of await buttons.all()) await expect(b).toBeDisabled();
  await expect(main.getByText('Sending…')).toBeVisible();
  await release();
  // Another may be there, for what hasn't happened.
  const said = main.getByRole('status').filter({ hasText: /\S/ });
  await expect(said).toContainText(kind.done);
  // The focus moves to what came of it.
  await expect(said).toBeFocused();
  await expect(main.getByText('Sending…')).toHaveCount(0);
  // The core's proposal accept only tells the agent it was saved: the app never sends it.
  expect(api.requests.filter((r) => /\/proposals\/[^/]+\/accept$/.test(r.path))).toEqual([]);
  const sent = api.requests.filter((r) => `${r.method} ${r.path}` === kind.route);
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual(kind.body);
}

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      for (const kind of kinds) {
        test(`${kind.name} is answered from the list`, async ({ page }) => {
          const api = await fakeApi(page, {
            state: { ...canvas, ...(kind.state as Partial<State>) },
          });
          await page.goto('/');
          const item = page.locator('main').getByRole('link', { name: kind.item });
          await expect(item).toContainText('Review');
          await item.click();
          await expect(page).toHaveURL(kind.path);
          await answer(page, api, kind);
        });

        test(`${kind.name} is answered from its link`, async ({ page }) => {
          const api = await fakeApi(page, {
            state: { ...canvas, ...(kind.state as Partial<State>) },
          });
          await page.goto(kind.path);
          await answer(page, api, kind);
          // The core ending the request it took leaves what was done on the page.
          if (kind.path.startsWith('/approve/')) {
            api.state.approvals = [];
            await api.send(envelope(5, { kind: 'ended', id: kind.path.split('/').at(-1) }));
          }
          await expect(
            page.locator('main').getByRole('status').filter({ hasText: /\S/ }),
          ).toContainText(kind.done);
          await page.locator('main').getByRole('link', { name: 'Back to the overview' }).click();
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
        });
      }

      test('a proposal is reviewed in the form or declined here with a reason, never accepted', async ({
        page,
      }) => {
        const api = await fakeApi(page, {
          state: {
            ...canvas,
            approvals: [requests.proposal('a1'), requests.proposal('a4', { Origin: 'mini' })],
          },
        });
        api.on('POST /api/v1/proposals/a1/decline', () => ({ status: 204 }));
        await page.goto('/approve/a1');
        const main = page.locator('main');
        await expect(main.locator('[data-answers] button')).toHaveText(['Decline']);
        await expect(main).not.toContainText('comes next');
        const review = main.getByRole('link', { name: 'Review and add' });
        await expect(review).toHaveAttribute('href', '/add/project?proposal=a1');
        expect((await review.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await expect(main.getByRole('textbox', { name: 'Project name' })).toHaveCount(0);
        await main.getByRole('textbox', { name: /Reason/ }).fill('not now');
        await settled(page);
        await main.getByRole('button', { name: 'Decline' }).click();
        await expect(main.getByRole('status')).toContainText('Declined');

        // From a server removed from Nearhost while it waited: it says so, Decline only.
        await page.goto('/approve/a4');
        await expect(main).toContainText('mini, which is no longer in Nearhost');
        await expect(main).toContainText(
          'mini is no longer in Nearhost, so this project can’t be added.',
        );
        await expect(main.locator('[data-answers] button')).toHaveText(['Decline']);
        await expect(main.getByRole('link', { name: 'Review and add' })).toHaveCount(0);

        const posts = api.requests.filter((r) => r.method === 'POST');
        expect(posts.map((r) => [r.path, r.body])).toEqual([
          ['/api/v1/proposals/a1/decline', { reason: 'not now' }],
        ]);
      });

      test('a link to a request that is gone says it is no longer waiting', async ({ page }) => {
        await fakeApi(page, { state: canvas });
        await page.goto('/approve/nope');
        const main = page.locator('main');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(
          'This request is no longer waiting',
        );
        await expect(main).toContainText('before this page opened');
        await page.goto('/change/storefront');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText('Change to storefront');
        await expect(main).toContainText('This request is no longer waiting');
        await main.getByRole('link', { name: 'Back to the overview' }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
      });

      test('a request that ends while it is open says so in place', async ({ page }) => {
        const api = await fakeApi(page, {
          state: {
            ...canvas,
            approvals: [requests.pass('a2')],
            projects: {
              ...canvas.projects,
              storefront: project('running', { Pending: requests.change }),
            },
          },
        });
        await page.goto('/approve/a2');
        const main = page.locator('main');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText('Open port 5173?');
        api.state.approvals = [];
        await api.send(envelope(5, { kind: 'ended', id: 'a2' }));
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(
          'This request is no longer waiting',
        );
        await expect(main).toContainText('It ended while this page was open');
        await expect(main.locator('[data-answers] button')).toHaveCount(0);

        await page.goto('/change/storefront');
        await expect(main.getByRole('button', { name: 'Approve the change' })).toBeVisible();
        api.state.projects!.storefront.Pending = null;
        await api.send(envelope(6, { kind: 'config' }));
        await expect(main).toContainText('This request is no longer waiting');
        await expect(main).toContainText('It ended while this page was open');
      });

      test("an answer that fails shows the problem's title, and can be tried again", async ({
        page,
      }) => {
        const api = await fakeApi(page, { state: { ...canvas, approvals: [requests.pass('a2')] } });
        api.on('POST /api/v1/passthroughs/requests/a2/answer', () => ({
          status: 500,
          body: { error: 'x', title: 'the grant store is locked', status: 500 },
        }));
        await page.goto('/approve/a2');
        const main = page.locator('main');
        await settled(page);
        await main.getByRole('button', { name: 'Open port 5173' }).click();
        await expect(main.getByRole('alert')).toHaveText('the grant store is locked');
        await expect(main.getByRole('alert')).toBeFocused();
        await expect(main.getByRole('button', { name: 'Open port 5173' })).toBeEnabled();
      });

      test('an answer to a request that had ended says already answered', async ({ page }) => {
        const api = await fakeApi(page, { state: { ...canvas, approvals: [requests.doc('a3')] } });
        api.on('POST /api/v1/documents/requests/a3/answer', () => ({
          status: 409,
          body: {
            error: 'the request for plans/checkout.md has ended: declined',
            title: 'the request for plans/checkout.md has ended: declined',
            status: 409,
            code: 'control.request-ended',
            ended: true,
          },
        }));
        await page.goto('/approve/a3');
        const main = page.locator('main');
        await settled(page);
        await main.getByRole('button', { name: 'Show the document' }).click();
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(
          'This request is no longer waiting',
        );
        await expect(main).toContainText('Already answered');
        await expect(main.locator('[data-answers] button')).toHaveCount(0);
      });

      test('a Yes the core could not carry out ends the request and says why', async ({ page }) => {
        // As the core answers when the passthrough won't open: it ends the request, 409 ended.
        const api = await fakeApi(page, { state: { ...canvas, approvals: [requests.pass('a2')] } });
        api.on('POST /api/v1/passthroughs/requests/a2/answer', () => ({
          status: 409,
          body: {
            error: 'build-box isn’t connected',
            title: 'build-box isn’t connected',
            status: 409,
            code: 'control.request-ended',
            ended: true,
          },
        }));
        await page.goto('/approve/a2');
        const main = page.locator('main');
        await settled(page);
        await main.getByRole('button', { name: 'Open port 5173' }).click();
        await expect(main.getByRole('heading', { level: 1 })).toHaveText(
          'This request is no longer waiting',
        );
        await expect(main).toContainText('This request has ended: build-box isn’t connected');
        await expect(main).not.toContainText('Already answered');
        await expect(main.getByText(/This request has ended/)).toBeFocused();
      });

      test('while the machine cannot be reached, answers are off and say why', async ({ page }) => {
        const api = await fakeApi(page, { state: { ...canvas, approvals: [requests.pass('a2')] } });
        await page.goto('/approve/a2');
        const main = page.locator('main');
        await expect(main.getByRole('button', { name: 'Open port 5173' })).toBeEnabled();
        api.on('GET /api/v1/state', () => ({ status: 502, body: { title: 'Bad', status: 502 } }));
        await api.drop();
        for (const b of await main.locator('[data-answers] button').all()) {
          await expect(b).toBeDisabled();
        }
        await expect(main).toContainText(/Can't reach leto\..*answering waits until it's back\./);
      });

      test("an agent's long, right-to-left or HTML text stays text, inside its card", async ({
        page,
      }) => {
        const long = 'x'.repeat(300);
        const rtl = 'שרת הפיתוח של החנות';
        const html = '<img src=x onerror="window.__hacked=1">';
        await fakeApi(page, {
          state: {
            ...canvas,
            approvals: [
              requests.pass('a2', { Label: `${rtl} ${long}`, Requester: html }),
              requests.proposal('a1', { Name: long, Path: `/home/${rtl}/${long}` }),
            ],
          },
        });
        for (const path of ['/', '/approve/a2', '/approve/a1']) {
          await page.goto(path);
          await expect(page.locator('main')).toContainText(rtl);
          if (path !== '/approve/a1') await expect(page.locator('main')).toContainText(html);
          const overflow = await page.evaluate(() => {
            const width = document.documentElement.clientWidth;
            const out: string[] = [];
            if (document.documentElement.scrollWidth > width) out.push('page');
            for (const el of document.querySelectorAll('main *')) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && (r.right > width + 0.5 || r.left < -0.5)) {
                out.push(`${el.tagName}.${el.className}`);
              }
            }
            return out;
          });
          expect(overflow).toEqual([]);
          expect(await page.evaluate(() => (window as { __hacked?: number }).__hacked)).toBe(
            undefined,
          );
        }
      });
    });
  }
}

// The label is one flow of text around the names in it, not a column for each part.
for (const width of [320, 390]) {
  const Origin = 'build-box-in-the-back-room-of-the-studio';
  const kinds = {
    passthrough: requests.pass('a1', { Origin }),
    document: requests.doc('a1', { Origin }),
    media: requests.media('a1', { Origin }),
  };
  for (const [kind, approval] of Object.entries(kinds)) {
    test(`Always allow a ${kind} reads as one sentence at ${width} px`, async ({ page }) => {
      expect(Origin).toHaveLength(40);
      await page.setViewportSize({ width, height: 844 });
      await fakeApi(page, { state: { ...canvas, approvals: [approval] } });
      await page.goto('/approve/a1');
      const always = page.locator('main').getByRole('button', { name: /^Always allow/ });
      await expect(always).toContainText(Origin);
      const label = await always.evaluate((button) => {
        const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
        const broken: string[] = [];
        const starts: { word: string; x: number; y: number }[] = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          for (const m of n.nodeValue!.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(n, m.index);
            range.setEnd(n, m.index + m[0].length);
            const rects = [...range.getClientRects()];
            if (new Set(rects.map((r) => Math.round(r.top))).size > 1) broken.push(m[0]);
            starts.push({ word: m[0], x: rects[0].left, y: Math.round(rects[0].top) });
          }
        }
        return {
          children: button.childElementCount,
          bdis: [...button.querySelectorAll('bdi')].map((b) => getComputedStyle(b).display),
          broken,
          // Each word is after the one before it: to its right, or on a line below.
          inOrder: starts.every(
            (w, i) =>
              i === 0 ||
              w.y > starts[i - 1].y + 4 ||
              (Math.abs(w.y - starts[i - 1].y) <= 4 && w.x > starts[i - 1].x),
          ),
          fits: button.scrollWidth <= button.clientWidth,
        };
      });
      expect(label.children).toBe(1);
      expect(label.bdis).toEqual(['inline', 'inline']);
      // Only the server's name, longer than a line, may break inside.
      expect(label.broken.filter((w) => w !== Origin)).toEqual([]);
      expect(label.inOrder).toBe(true);
      expect(label.fits).toBe(true);
    });
  }
}

// Always allow that couldn't be saved still answered the request, but nothing says it will last.
for (const { kind, approval, route, name, done } of [
  {
    kind: 'passthrough',
    approval: requests.pass('a1'),
    route: 'POST /api/v1/passthroughs/requests/a1/answer',
    name: 'Always allow Claude Code to open ports on build-box',
    done: 'Port 5173 is open on leto.',
  },
  {
    kind: 'document',
    approval: requests.doc('a1'),
    route: 'POST /api/v1/documents/requests/a1/answer',
    name: 'Always allow Codex to show documents on leto',
    done: 'plans/checkout.md is shown in Files.',
  },
]) {
  test(`an Always allow of a ${kind} that wasn’t saved promises nothing more`, async ({ page }) => {
    const api = await fakeApi(page, { state: { ...canvas, approvals: [approval] } });
    api.on(route, () => ({
      status: 500,
      body: { error: 'x', title: 'the disk is full', status: 500, allowNotSaved: true },
    }));
    await page.goto('/approve/a1');
    const main = page.locator('main');
    await settled(page);
    await main.getByRole('button', { name }).click();
    await expect(main.getByRole('alert')).toContainText("Always allow wasn't saved");
    await expect(main.getByRole('status')).toHaveText(done);
  });
}

test('what hides in the names of a request is shown, in its answers and after them too', async ({
  page,
}) => {
  const names = { Doc: 'a\u202eb.md', Root: '/srv/a\u202eb', Requester: 'a\u202eb' };
  const api = await fakeApi(page, {
    state: { ...canvas, approvals: [requests.doc('a1', names)] },
  });
  api.on('POST /api/v1/documents/requests/a1/answer', () => ({ status: 204 }));
  await page.goto('/approve/a1');
  const main = page.locator('main');
  await expect(main.getByRole('button', { name: /^Always allow a<U\+202E>b to/ })).toBeVisible();
  await expect(main).toContainText('/srv/a<U+202E>b');
  await expect(main).not.toContainText('\u202e');
  await settled(page);
  await main.getByRole('button', { name: /^Always allow/ }).click();
  await expect(main.getByRole('status')).toContainText('a<U+202E>b.md is shown in Files.');
  await expect(main).not.toContainText('\u202e');
});

test('a project’s name and why it asks are apart from the words around them', async ({ page }) => {
  const name = 'חנות 2';
  const change = structuredClone(requests.change);
  change!.Items![0].Why = 'אתר 3';
  const api = await fakeApi(page, {
    state: { ...canvas, projects: { [name]: project('running', { Pending: change }) } },
  });
  api.on(`POST /api/v1/projects/${encodeURIComponent(name)}/change/decline`, () => ({
    status: 204,
  }));
  await page.goto(`/change/${encodeURIComponent(name)}`);
  const main = page.locator('main');
  await expect(main.locator('.intro bdi')).toHaveText(name);
  await expect(main.locator('.why bdi').first()).toHaveText('אתר 3');
  await settled(page);
  await main.getByRole('button', { name: 'Decline' }).click();
  await expect(main.getByRole('status').first()).toHaveText(
    `Declined. ${name} keeps serving what was approved before.`,
  );
  await expect(main.locator('.done bdi')).toHaveText(name);
  await page.goto('/change/%D7%90%202');
  await expect(main.locator('.note bdi').first()).toHaveText('א 2');
});

// D: alone, as the path is, would be easy to miss.
for (const { name, viewport } of [
  { name: 'phone', viewport: { width: 320, height: 844 } },
  { name: 'desktop', viewport: { width: 1280, height: 900 } },
])
  for (const [root, whole] of [
    ['/D:', 'drive D:'],
    ['//srv/share', 'the share \\\\srv\\share'],
  ])
    test(`a document from ${whole} says it is everything on it, on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const api = await fakeApi(page, {
        state: { ...canvas, approvals: [requests.doc('a1', { Root: root })] },
      });
      api.on('POST /api/v1/documents/requests/a1/answer', () => ({ status: 204 }));
      await page.goto('/');
      const main = page.locator('main');
      const item = main.getByRole('link', { name: /wants to show checkout\.md/ });
      await expect(item).toContainText(`Would serve everything on ${whole}.`);
      await item.click();
      await expect(main.locator('dd').nth(1)).toHaveText(`Everything on ${whole}`);
      const serves = `Nearhost will serve everything on ${whole}, except dotfiles.`;
      const lets = `Always allow lets Codex on leto show documents from the top of ${whole} without asking.`;
      await expect(main.getByText(serves)).toBeVisible();
      await expect(
        main.getByRole('button', { name: 'Show the document' }),
      ).toHaveAccessibleDescription(serves);
      const always = main.getByRole('button', { name: /^Always allow/ });
      await expect(always).toHaveAccessibleDescription(lets);
      expect(
        await page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          return scrollWidth - clientWidth;
        }),
      ).toBe(0);
      await settled(page);
      await always.click();
      await expect(main.getByRole('status')).toContainText(
        `Codex can show documents from the top of ${whole} without asking.`,
      );
    });

// An agent can open something, and so raise or end a notice, at a moment it chooses. What is above
// the answers must never put another one under a finger that is on its way.
const asked = [
  {
    kind: 'document',
    approval: requests.doc('a1'),
    route: 'POST /api/v1/documents/requests/a1/answer',
    yes: 'Show the document',
    said: { status: 204 },
  },
  {
    kind: 'passthrough',
    approval: requests.pass('a1'),
    route: 'POST /api/v1/passthroughs/requests/a1/answer',
    yes: 'Open port 5173',
    said: { status: 204 },
  },
  {
    kind: 'media',
    approval: requests.media('a1'),
    route: 'POST /api/v1/media/requests/a1/answer',
    yes: 'Show the files',
    said: { body: { collection: '' } },
  },
] as const;
type Asked = (typeof asked)[number];

const answerButtons = (page: Page) => page.locator('main [data-answers] button');
const movedText = 'The answers had just moved, so nothing was sent. Press again.';

async function openAsked(page: Page, { approval, route, yes, said }: Asked) {
  const api = await fakeApi(page, {
    state: { ...canvas, documents: [trees[1]!], approvals: [approval] },
    session: { opensLinks: false },
  });
  api.on(route, () => said);
  await page.goto('/approve/a1');
  const show = page.getByRole('button', { name: yes, exact: true });
  await expect(show).toBeEnabled();
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
  await settled(page);
  const sent = () =>
    api.requests.filter((r) => `${r.method} ${r.path}` === route).map((r) => r.body);
  return { api, show, sent };
}

/** A notice below the header, as high as given, or none. */
const notice = (page: Page, height: number) =>
  page.evaluate((height) => {
    document.querySelector('#a-notice')?.remove();
    if (height === 0) return;
    const bar = document.createElement('div');
    bar.id = 'a-notice';
    bar.style.cssText = `flex: none; height: ${height}px`;
    document.querySelector('[data-shell] > header')!.after(bar);
  }, height);

const middleOf = async (button: ReturnType<Page['locator']>) => {
  const { x, y, width, height } = (await button.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
};

/** Stops the page's clock, and its frames with it: what is done next is all done at once. */
async function stopClock(page: Page) {
  await page.clock.pauseAt(new Date(Date.now() + 2000));
}

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1194, 834],
] as const) {
  for (const ask of asked) {
    test.describe(`the answers to a ${ask.kind} request at ${width}×${height}`, () => {
      test.use({ viewport: { width, height }, hasTouch: true });

      test('stay where they are as something is opened, which is told on leaving', async ({
        page,
      }) => {
        const { api } = await openAsked(page, ask);
        const boxes = () =>
          answerButtons(page).evaluateAll((all) =>
            all.map((b) => {
              const { x, y, width, height } = b.getBoundingClientRect();
              return [x, y, width, height];
            }),
          );
        const before = await boxes();
        expect(before).toHaveLength(3);
        const reads = () => api.requests.filter((r) => r.path.endsWith('/state')).length;
        const shown = { origin: 'build-box', requester: 'codex', doc: 'docs/rate-limits.html' };
        for (const [i, documents] of [[...trees], [trees[1]!], [...trees]].entries()) {
          const was = reads();
          api.state.documents = documents;
          await api.send(envelope(i + 2, { kind: 'shown', shown }));
          await expect.poll(reads).toBeGreaterThan(was);
          await page.waitForTimeout(100);
          expect(await boxes()).toEqual(before);
        }
        await expect(page.locator('[data-opened-banner]')).toHaveCount(0);
        await page.locator('header').getByRole('link').click();
        await expect(page.locator('[data-opened-banner]')).toContainText('Codex opened');
      });

      for (const how of ['mouse', 'touch'] as const) {
        test(`take no press just after another notice comes or goes, by ${how}`, async ({
          page,
        }) => {
          await page.clock.install();
          const { show, sent } = await openAsked(page, ask);
          const press = (x: number, y: number) =>
            how === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y);
          await stopClock(page);
          // As in Safari, which doesn't scroll to keep what is on the screen in place.
          await page.addStyleTag({ content: 'html { overflow-anchor: none }' });
          const bring = () =>
            show.evaluate(
              (b, block) => b.scrollIntoView({ block }),
              height > 400 ? ('nearest' as const) : ('center' as const),
            );
          const moves = async (from: number, to: number) => {
            await notice(page, from);
            await bring();
            await page.clock.runFor(1000);
            const [x, y] = await middleOf(show);
            await notice(page, to);
            const [, now] = await middleOf(show);
            if (Math.abs(now - y) < 1) return false;
            await press(x, y);
            await page.waitForTimeout(50);
            expect(sent()).toEqual([]);
            return true;
          };
          const moved = [
            await moves(57, 0),
            await moves(0, 57),
            await moves(103, 0),
            await moves(0, 103),
          ];
          // Media's answers can keep to the window's edge, and a short window at the page's end
          // keeps them where they are as the page gets shorter.
          const away = height > 400;
          if (ask.kind !== 'media') expect(moved).toEqual([away, true, away, true]);
          expect(sent()).toEqual([]);
          await bring();
          await page.clock.runFor(500);
          const [x, y] = await middleOf(show);
          await press(x, y);
          await expect.poll(sent).toEqual([{ answer: 'yes' }]);
        });
      }
    });
  }
}

test.describe('a press and what moves', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  const [ask] = asked;

  test('one that began before the answers moved doesn’t answer, however late it ends', async ({
    page,
  }) => {
    const { show, sent } = await openAsked(page, ask);
    await notice(page, 10);
    await page.waitForTimeout(600);
    const [x, y] = await middleOf(show);
    await page.mouse.move(x, y);
    await page.mouse.down();
    // The same button is still under it.
    await notice(page, 0);
    await page.waitForTimeout(600);
    await page.mouse.up();
    await expect(page.getByRole('alert')).toHaveText(movedText);
    expect(sent()).toEqual([]);
    await show.click();
    await expect.poll(sent).toEqual([{ answer: 'yes' }]);
  });

  test('the first press answers at once, as the card still comes', async ({ page }) => {
    const api = await fakeApi(page, { state: { ...canvas, approvals: [ask.approval] } });
    api.on(ask.route, () => ask.said);
    await page.goto('/');
    await expect.poll(() => api.streams()).toBeGreaterThan(0);
    await page.locator('a[href="/approve/a1"]').first().click();
    const show = page.getByRole('button', { name: ask.yes, exact: true });
    await expect(show).toBeEnabled();
    const [x, y] = await middleOf(show);
    await page.mouse.click(x, y);
    await expect
      .poll(() => api.requests.filter((r) => `${r.method} ${r.path}` === ask.route).length)
      .toBe(1);
  });

  test('scrolling by hand isn’t a move, and neither is the press itself', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 400 });
    await page.clock.install();
    const { show, sent } = await openAsked(page, ask);
    await show.scrollIntoViewIfNeeded();
    await stopClock(page);
    await page.clock.runFor(1000);
    await page.evaluate(() => window.scrollBy(0, -20));
    await page.clock.runFor(50);
    const [x, y] = await middleOf(show);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.clock.runFor(300);
    await page.mouse.up();
    await expect.poll(sent).toEqual([{ answer: 'yes' }]);
  });

  test('answers that keep moving say why a press did nothing, and the keyboard answers', async ({
    page,
  }) => {
    const { show, sent } = await openAsked(page, ask);
    await page.evaluate(() => {
      const bar = document.createElement('div');
      bar.style.flex = 'none';
      document.querySelector('[data-shell] > header')!.after(bar);
      let on = false;
      setInterval(() => {
        on = !on;
        bar.style.height = on ? '10px' : '0';
      }, 50);
    });
    await page.waitForTimeout(200);
    const [x, y] = await middleOf(show);
    await page.mouse.click(x, y);
    await expect(page.getByRole('alert')).toHaveText(movedText);
    expect(sent()).toEqual([]);
    await show.focus();
    await page.keyboard.press('Enter');
    await expect.poll(sent).toEqual([{ answer: 'yes' }]);
  });

  test('a proposal and a project’s change take no press just after they move', async ({ page }) => {
    await page.clock.install();
    const api = await fakeApi(page, {
      state: {
        approvals: [requests.proposal('a1')],
        projects: {
          ...canvas.projects,
          storefront: project('running', { Pending: requests.change }),
        },
      },
    });
    for (const [path, name] of [
      ['/approve/a1', 'Decline'],
      ['/change/storefront', 'Approve the change'],
    ]) {
      await page.goto(path);
      const button = page.getByRole('button', { name });
      await expect(button).toBeEnabled();
      await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
      await notice(page, 10);
      await page.waitForTimeout(600);
      await button.scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      const [x, y] = await middleOf(button);
      await stopClock(page);
      await notice(page, 0);
      await page.mouse.click(x, y);
      await page.clock.resume();
      await expect(page.getByRole('alert')).toHaveText(movedText);
    }
    expect(
      api.requests.filter((r) => r.method === 'POST' && /proposals|change/.test(r.path)),
    ).toEqual([]);
  });
});

// A project's .nearhostrc can be replaced at a moment an agent chooses, by one that asks for as
// much: nothing moves then. Only what was read may be approved, so the first press after it only
// says that the file changed, however late it comes.
test.describe('a change the file replaces', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const changedText =
    'The .nearhostrc file changed since you last looked, so nothing was sent. Check what it asks for now, then press again.';
  const asks = (SHA256: string, Port: number) => ({
    ...requests.change,
    SHA256,
    Project: {
      ...requests.change.Project,
      Routes: [{ Port, Role: 'loopback' as const, Label: 'db', Hosts: null }],
    },
    Items: [{ Port, Host: '', Why: 'binds localhost on this machine', Option: 'loopback' }],
  });
  const how = (page: Page, button: ReturnType<Page['locator']>) => ({
    mouse: async () => page.mouse.click(...(await middleOf(button))),
    touch: async () => page.touchscreen.tap(...(await middleOf(button))),
    Enter: () => page.keyboard.press('Enter'),
    Space: () => page.keyboard.press('Space'),
  });

  /** The page of change a, with time standing still. */
  async function open(page: Page) {
    await page.clock.install();
    const api = await fakeApi(page, {
      state: {
        ...canvas,
        projects: {
          ...canvas.projects,
          storefront: project('running', { Pending: asks('a', 1111) }),
        },
      },
    });
    for (const which of ['accept', 'decline'])
      api.on(`POST /api/v1/projects/storefront/change/${which}`, () => ({ status: 204 }));
    await page.goto('/change/storefront');
    const main = page.locator('main');
    await expect(main).toContainText('localhost:1111');
    await expect.poll(() => api.streams()).toBeGreaterThan(0);
    await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
    // Clear of the tabs.
    const bring = () =>
      main.locator('[data-answers]').evaluate((a) => a.scrollIntoView({ block: 'center' }));
    await bring();
    await settled(page);
    await stopClock(page);
    let seq = 1;
    const replace = async (sha: string, port: number) => {
      api.state.projects!.storefront.Pending = asks(sha, port);
      await api.send(envelope(++seq, { kind: 'config' }));
      await expect
        .poll(async () => {
          await page.clock.runFor(20);
          return main.textContent();
        })
        .toContain(`localhost:${port}`);
      await bring();
    };
    const sent = () =>
      api.requests
        .filter((r) => /\/change\//.test(r.path))
        .map((r) => [r.path.split('/').at(-1), r.body]);
    /** That the last press was refused, and said so. */
    const refused = async () => {
      await page.clock.runFor(200);
      await expect(page.getByRole('alert')).toHaveText(changedText);
      expect(sent()).toEqual([]);
    };
    return { api, main, replace, sent, refused };
  }

  for (const [name, which] of [
    ['Approve the change', 'accept'],
    ['Decline', 'decline'],
  ] as const) {
    for (const [width, height, wait, by] of [
      [390, 844, 0, 'mouse'],
      [390, 844, 0, 'touch'],
      [390, 844, 0, 'Enter'],
      [390, 844, 0, 'Space'],
      [390, 844, 5000, 'mouse'],
      [390, 844, 5000, 'touch'],
      [390, 844, 5000, 'Enter'],
      [844, 390, 5000, 'mouse'],
      [844, 390, 5000, 'touch'],
      [844, 390, 5000, 'Enter'],
    ] as const) {
      test(`${name}, ${wait} ms after, by ${by} at ${width}×${height}, is refused once`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        const { main, replace, sent, refused } = await open(page);
        // The second moves nothing.
        await replace('b', 2222);
        await page.clock.runFor(1000);
        const button = main.getByRole('button', { name });
        await button.focus();
        await replace('c', 3333);
        await page.clock.runFor(wait);
        await how(page, button)[by]();
        await refused();
        await page.clock.runFor(500);
        await how(page, button)[by]();
        await expect.poll(sent).toEqual([[which, { sha: 'c' }]]);
      });
    }

    for (const by of ['mouse', 'Space'] as const) {
      test(`${name} held by ${by} as it is replaced sends nothing`, async ({ page }) => {
        const { main, replace, sent, refused } = await open(page);
        const button = main.getByRole('button', { name });
        await button.focus();
        await page.mouse.move(...(await middleOf(button)));
        if (by === 'mouse') await page.mouse.down();
        else await page.keyboard.down(by);
        await replace('c', 3333);
        await page.clock.runFor(1000);
        if (by === 'mouse') await page.mouse.move(...(await middleOf(button)));
        if (by === 'mouse') await page.mouse.up();
        else await page.keyboard.up(by);
        await refused();
        await page.clock.runFor(500);
        await button.press('Enter');
        await expect.poll(sent).toEqual([[which, { sha: 'c' }]]);
      });
    }

    test(`${name} takes the first press where nothing was replaced`, async ({ page }) => {
      const { main, sent } = await open(page);
      await page.clock.runFor(1000);
      await how(page, main.getByRole('button', { name })).mouse();
      await expect.poll(sent).toEqual([[which, { sha: 'a' }]]);
    });

    test(`a double tap on ${name} sends nothing, and tells of itself`, async ({ page }) => {
      const { main, replace, sent, refused } = await open(page);
      const press = how(page, main.getByRole('button', { name }));
      await replace('b', 2222);
      await page.clock.runFor(5000);
      await press.touch();
      await page.clock.runFor(150);
      await press.touch();
      await refused();
      await page.clock.runFor(100);
      await press.touch();
      await refused();
      await page.clock.runFor(500);
      await press.touch();
      await expect.poll(sent).toEqual([[which, { sha: 'b' }]]);
    });
  }

  test('another replacement starts it again, and each is told anew', async ({ page }) => {
    const { main, replace, sent, refused } = await open(page);
    const press = how(page, main.getByRole('button', { name: 'Approve the change' }));
    const note = main.locator('[data-replaced]');
    await replace('b', 2222);
    const first = (await note.textContent())!;
    // The live region was there before what it says.
    const region = await note.evaluateHandle((n) => n.closest('[role=status]'));
    await page.clock.runFor(5000);
    await press.mouse();
    await refused();
    await page.clock.runFor(1000);
    await replace('c', 3333);
    await expect(note).not.toHaveText(first);
    expect(await note.evaluate((n, r) => n.closest('[role=status]') === r, region)).toBe(true);
    // What was said was of the one before.
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.clock.runFor(5000);
    await press.mouse();
    await refused();
    await page.clock.runFor(500);
    await press.mouse();
    await expect.poll(sent).toEqual([['accept', { sha: 'c' }]]);
  });

  test('a key that never came up refuses nothing later, and never in silence', async ({ page }) => {
    const { main, replace, sent, refused } = await open(page);
    const button = main.getByRole('button', { name: 'Approve the change' });
    await replace('b', 2222);
    // As the keyboard's click, without the key going up.
    await button.evaluate((b) => {
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      (b as HTMLElement).click();
    });
    await refused();
    await page.clock.runFor(11_000);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await button.evaluate((b) => (b as HTMLElement).click());
    await refused();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.clock.runFor(1000);
    await button.evaluate((b) => (b as HTMLElement).click());
    await expect.poll(sent).toEqual([['accept', { sha: 'b' }]]);
  });

  test('the time the app was out of sight doesn’t count', async ({ page }) => {
    const { main, replace, sent, refused } = await open(page);
    const press = how(page, main.getByRole('button', { name: 'Approve the change' }));
    const turn = (to: 'hidden' | 'visible') =>
      page.evaluate((to) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
        document.dispatchEvent(new Event('visibilitychange'));
      }, to);
    await replace('b', 2222);
    await page.clock.runFor(5000);
    await press.mouse();
    await refused();
    await turn('hidden');
    await page.clock.runFor(60_000);
    await turn('visible');
    await press.mouse();
    await refused();
    await page.clock.runFor(500);
    await press.mouse();
    await expect.poll(sent).toEqual([['accept', { sha: 'b' }]]);
  });

  test('one that came while the app was offline is refused once too', async ({ page }) => {
    const { api, main, sent, refused } = await open(page);
    let down = true;
    await page.route('**/api/**', (route) => (down ? route.abort() : route.fallback()));
    await api.drop();
    await expect
      .poll(async () => {
        await page.clock.runFor(3000);
        return main.getByRole('button', { name: 'Approve the change' }).count();
      })
      .toBe(0);
    api.state.projects!.storefront.Pending = asks('b', 2222);
    down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    const button = main.getByRole('button', { name: 'Approve the change' });
    await expect
      .poll(async () => {
        await page.clock.runFor(100);
        return (await button.count()) > 0 && (await button.isEnabled());
      })
      .toBe(true);
    await main.locator('[data-answers]').evaluate((a) => a.scrollIntoView({ block: 'center' }));
    await page.clock.runFor(5000);
    await how(page, button).mouse();
    await refused();
    await page.clock.runFor(500);
    await how(page, button).mouse();
    await expect.poll(sent).toEqual([['accept', { sha: 'b' }]]);
  });

  for (const [name, which, said] of [
    ['Decline', 'decline', 'Declined.'],
    ['Approve the change', 'accept', 'Approved'],
  ] as const) {
    test(`${name} as the file is replaced says that the new one waits`, async ({ page }) => {
      const { api, main, sent } = await open(page);
      const route = `POST /api/v1/projects/storefront/change/${which}`;
      api.on(route, async () => {
        api.state.projects!.storefront.Pending = asks('b', 2222);
        await api.send(envelope(2, { kind: 'config' }));
        return { status: 204 };
      });
      await how(page, main.getByRole('button', { name })).mouse();
      await expect
        .poll(async () => {
          await page.clock.runFor(20);
          return main.textContent();
        })
        .toContain(said);
      await expect(main).toContainText('The file changed since, and what it asks for now waits');
      api.on(route, () => ({ status: 204 }));
      await main.getByRole('button', { name: 'See what it asks for now' }).click();
      await expect(main).toContainText('localhost:2222');
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      await main.locator('[data-answers]').evaluate((a) => a.scrollIntoView({ block: 'center' }));
      await page.clock.runFor(1000);
      const button = main.getByRole('button', { name });
      await how(page, button).mouse();
      await page.clock.runFor(200);
      await expect(page.getByRole('alert')).toHaveText(changedText);
      await page.clock.runFor(500);
      await how(page, button).mouse();
      await expect.poll(sent).toEqual([
        [which, { sha: 'a' }],
        [which, { sha: 'b' }],
      ]);
    });
  }

  test('one that only just came up takes no press either', async ({ page }) => {
    await page.clock.install();
    const api = await fakeApi(page, {
      state: {
        ...canvas,
        projects: {
          ...canvas.projects,
          storefront: project('running', { Pending: asks('a', 1111) }),
        },
      },
    });
    api.on('POST /api/v1/projects/storefront/change/accept', () => ({ status: 204 }));
    await page.goto('/');
    await expect.poll(() => api.streams()).toBeGreaterThan(0);
    await stopClock(page);
    await page.evaluate(() =>
      document.querySelector<HTMLElement>('a[href="/change/storefront"]')!.click(),
    );
    const button = page.getByRole('button', { name: 'Approve the change' });
    await expect
      .poll(async () => {
        await page.clock.runFor(20);
        return button.count();
      })
      .toBe(1);
    await page.mouse.click(...(await middleOf(button)));
    await page.clock.runFor(200);
    await expect(page.getByRole('alert')).toContainText('had only just come up');
    expect(api.requests.filter((r) => /\/change\//.test(r.path))).toEqual([]);
  });
});

test.describe('a press that is dropped', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  const [ask, port] = asked;

  test('one that turned into a scroll says nothing of a later click', async ({ page }) => {
    for (const end of ['pointercancel', 'pointerup']) {
      const { show, sent } = await openAsked(page, ask);
      await show.evaluate((b, end) => {
        const init = { bubbles: true, pointerId: 7, pointerType: 'touch' };
        b.dispatchEvent(new PointerEvent('pointerdown', init));
        // It ends off the answers.
        (end === 'pointerup' ? document.body : b).dispatchEvent(new PointerEvent(end, init));
      }, end);
      await notice(page, 10);
      await page.waitForTimeout(600);
      // As some assistive technology presses: with no pointer of its own.
      await show.evaluate((b) =>
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })),
      );
      await expect.poll(sent).toEqual([{ answer: 'yes' }]);
    }
  });

  test('says so each time', async ({ page }) => {
    const { show, sent } = await openAsked(page, ask);
    await page.evaluate(() => {
      const w = window as { __said?: number };
      w.__said = 0;
      new MutationObserver((records) => {
        for (const r of records)
          for (const n of r.addedNodes)
            if (
              n instanceof Element &&
              (n.matches('[role=alert]') || n.querySelector('[role=alert]'))
            )
              w.__said!++;
      }).observe(document.body, { childList: true, subtree: true });
    });
    for (const [i, height] of [10, 0].entries()) {
      await notice(page, height);
      await page.mouse.click(...(await middleOf(show)));
      await expect(page.getByRole('alert')).toHaveText(movedText);
      await expect
        .poll(() => page.evaluate(() => (window as { __said?: number }).__said))
        .toBe(i + 1);
      await page.waitForTimeout(600);
    }
    expect(sent()).toEqual([]);
  });

  for (const [width, height] of [
    [390, 620],
    [844, 390],
    [1194, 500],
  ] as const) {
    test(`says so in view at ${width}×${height}, and moves no answer`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { show, sent } = await openAsked(page, ask);
      // As in Safari, which doesn't scroll to keep what is on the screen in place.
      await page.addStyleTag({ content: 'html { overflow-anchor: none }' });
      await show.evaluate(
        (b, wide) => b.scrollIntoView({ block: wide ? 'end' : 'center' }),
        width > 1023,
      );
      await page.waitForTimeout(600);
      const boxes = () =>
        answerButtons(page).evaluateAll((all) =>
          all.map((b) => [b.getBoundingClientRect().left, b.getBoundingClientRect().top]),
        );
      const [, was] = await middleOf(show);
      await notice(page, 20);
      const before = await boxes();
      const [x, y] = await middleOf(show);
      expect(y).toBeGreaterThan(was + 10);
      await page.mouse.click(x, y);
      const alert = page.getByRole('alert');
      await expect(alert).toHaveText(movedText);
      const inView = await alert.evaluate((a) => {
        const box = a.getBoundingClientRect();
        const header = document.querySelector('[data-shell] > header')!.getBoundingClientRect();
        const tabs = document.querySelector('nav[aria-label="Sections"]')?.getBoundingClientRect();
        return box.top >= header.bottom && box.bottom <= (tabs?.height ? tabs.top : innerHeight);
      });
      expect(inView).toBe(true);
      expect(await boxes()).toEqual(before);
      expect(sent()).toEqual([]);
    });
  }

  test('a port that was approved can be opened from the bar there', async ({ page }) => {
    const { api, show } = await openAsked(page, port);
    await show.click();
    await expect(page.getByRole('status').filter({ hasText: 'is open on' })).toBeVisible();
    api.state.approvals = [];
    api.state.passthroughs = [
      {
        ID: 'P1',
        Server: 'build-box',
        Requester: 'claude-code',
        Session: '',
        Label: 'vite',
        Remote: 5173,
        Local: 5173,
        Opened: new Date().toISOString(),
        NetworkURL: 'https://vite.lab.example.dev',
      },
    ];
    await api.send(envelope(2, { kind: 'ended', id: 'a1' }));
    await expect(
      page.locator('[data-opened-banner]').getByRole('link', { name: /in browser$/ }),
    ).toBeVisible();
  });
});
