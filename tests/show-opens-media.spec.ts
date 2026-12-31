import { expect, test, type Page } from './test.js';
import { envelope, fakeApi, type FakeApi } from './fake-api.js';
import { canvas, heroes, requests } from './fixtures.js';
import type { State } from '../src/lib/api/types.js';

// An agent's request to show media: what it lists and says, and that a Yes leads to the files.

type Collection = NonNullable<State['media']>[number];
type MediaRequest = NonNullable<ReturnType<typeof requests.media>['media']>;

const answerPath = '/api/v1/media/requests/m1/answer';
const page1 = '/approve/m1';
const collectionPage = '/files/m/C1';
const notServed = 'These files aren’t served any more';

const main = (page: Page) => page.locator('main');
const rows = (page: Page) => main(page).locator('[data-request-files] li');
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });

/** n images in one folder, hero-1.jpg first. */
const numbered = (n: number): MediaRequest['Files'] =>
  Array.from({ length: n }, (_, i) => ({
    Name: `hero-${i + 1}.jpg`,
    Caption: '',
    Kind: 'image',
    Path: `/srv/art/hero-${i + 1}.jpg`,
  }));

async function withRequest(
  page: Page,
  extra: Partial<MediaRequest> = {},
  session = { opensLinks: false },
): Promise<FakeApi> {
  return fakeApi(page, {
    state: { ...canvas, approvals: [requests.media('m1', extra)] },
    session,
  });
}

async function openRequest(page: Page, api: FakeApi) {
  await page.goto('/');
  await page.goto(page1);
  await api.open();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(/^Show .*\?$/);
}

/** The core's state has the collection from now on, and the stream says so. */
async function serve(api: FakeApi, collection: Collection = heroes) {
  api.state.media = [collection];
  await api.send(
    envelope(6, {
      kind: 'shown',
      shown: {
        origin: 'local',
        requester: 'claude-code',
        doc: collection.Title,
        media: { id: collection.ID, files: collection.Files.length, titled: true },
      },
    }),
  );
}

/** Answers as the core does on a Yes: with the collection, which its state has at once or never. */
function servesOnAnswer(api: FakeApi, { late = false } = {}) {
  api.on(`POST ${answerPath}`, () => {
    api.state.approvals = [];
    queueMicrotask(() => {
      void api
        .send(envelope(5, { kind: 'ended', id: 'm1' }))
        .then(() => (late ? undefined : serve(api)));
    });
    return { status: 200, body: { collection: 'C1' } };
  });
}

const answers = (api: FakeApi) =>
  api.requests.filter((r) => r.method === 'POST' && r.path === answerPath).map((r) => r.body);

test('six files show four, then the rest with the focus on the fifth', async ({ page }) => {
  await withRequest(page);
  await page.goto(page1);
  await expect(main(page)).toContainText(
    'Claude Code on leto wants to show Homepage hero options.',
  );
  await expect(rows(page)).toHaveText(heroes.Files.slice(0, 4).map((f) => f.Name));
  const more = button(page, 'Show 2 more');
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await more.press('Enter');
  await expect(rows(page)).toHaveText(heroes.Files.map((f) => f.Name));
  await expect(rows(page).nth(4)).toBeFocused();
  await expect(more).toHaveCount(0);
  await expect(main(page).locator('[data-answers] button')).toHaveText([
    'Show the files',
    'Decline',
    'Always allow Claude Code to show media on leto',
  ]);
});

test('one file has its own words, and no more to show', async ({ page }) => {
  await withRequest(page, { Title: '', Files: numbered(1), CanAlways: false });
  await page.goto(page1);
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Show a file?');
  await expect(main(page)).toContainText('wants to show hero-1.jpg.');
  await expect(main(page)).toContainText(
    'Nearhost will serve this file and nothing else in the folder.',
  );
  await expect(main(page)).not.toContainText('Always allow');
  await expect(main(page).locator('button')).toHaveText(['Show the file', 'Decline']);
});

test('four files are all listed, and files of several folders by their paths', async ({ page }) => {
  const files = numbered(4);
  files[3].Path = '/srv/other/hero-4.jpg';
  await withRequest(page, { Files: files });
  await page.goto(page1);
  await expect(rows(page)).toHaveText(files.map((f) => f.Path));
  await expect(main(page).getByRole('button', { name: /more$/ })).toHaveCount(0);
  await expect(main(page).locator('[data-request-files]')).not.toContainText(/^\s*In /);
  await expect(main(page)).toContainText('nothing else in their folders.');
});

for (const [name, answer] of [
  ['Show the files', 'yes'],
  ['Always allow Claude Code to show media on leto', 'always'],
]) {
  test(`${name} goes to the files, and Back skips the request`, async ({ page }) => {
    const api = await withRequest(page);
    servesOnAnswer(api);
    await openRequest(page, api);
    await button(page, name).click();
    await expect(page).toHaveURL(collectionPage);
    await expect(main(page).getByRole('listitem')).toHaveCount(6);
    await expect(page.locator('[data-opened-banner]')).toHaveCount(0);
    expect(answers(api)).toEqual([{ answer }]);
    await page.goBack();
    await expect(page).toHaveURL('/');
  });
}

test('a core that opens links itself leaves the request page where it is', async ({ page }) => {
  const api = await withRequest(page, {}, { opensLinks: true });
  servesOnAnswer(api);
  await openRequest(page, api);
  await button(page, 'Show the files').click();
  await expect(main(page).getByRole('status')).toHaveText(
    'Homepage hero options is shown in Files.',
  );
  await expect(main(page).getByRole('status')).toBeFocused();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(page1);
});

/** Says from now on whether the page ever had text, however briefly. */
async function watchFor(page: Page, text: string) {
  await page.evaluate((t) => {
    const w = window as { __sawText?: boolean };
    w.__sawText = false;
    new MutationObserver(() => {
      if (document.body.textContent?.includes(t)) w.__sawText = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, text);
  return () => page.evaluate(() => (window as { __sawText?: boolean }).__sawText);
}

test('files the state has two seconds after the answer are opening until then', async ({
  page,
}) => {
  await page.clock.install();
  const api = await withRequest(page);
  servesOnAnswer(api, { late: true });
  await openRequest(page, api);
  const saw = await watchFor(page, notServed);
  await button(page, 'Show the files').click();
  await expect(page).toHaveURL(collectionPage);
  await expect(main(page).getByText('Opening…')).toBeVisible();
  await page.clock.runFor(2000);
  await expect(main(page).getByText('Opening…')).toBeVisible();
  await serve(api);
  await expect(main(page).getByRole('listitem')).toHaveCount(6);
  await expect(main(page).getByText('Opening…')).toHaveCount(0);
  expect(await saw()).toBe(false);
  // Once they were there, their end is said at once.
  api.state.media = [];
  await api.send(envelope(7, { kind: 'config' }));
  await expect(main(page).getByText(notServed)).toBeVisible();
});

test('files that never come aren’t served, after five seconds', async ({ page }) => {
  await page.clock.install();
  const api = await withRequest(page);
  servesOnAnswer(api, { late: true });
  await openRequest(page, api);
  await button(page, 'Show the files').click();
  await expect(main(page).getByText('Opening…')).toBeVisible();
  await page.clock.runFor(4000);
  await expect(main(page).getByText('Opening…')).toBeVisible();
  await page.clock.runFor(1500);
  await expect(main(page).getByText(notServed)).toBeVisible();
  await expect(main(page).getByText('Opening…')).toHaveCount(0);
});

test('an answer that fails stays on the request with why', async ({ page }) => {
  const api = await withRequest(page);
  api.on(`POST ${answerPath}`, () => ({
    status: 500,
    body: { error: 'x', title: 'the files can’t be read', status: 500 },
  }));
  await openRequest(page, api);
  await button(page, 'Show the files').click();
  await expect(main(page).getByRole('alert')).toHaveText('the files can’t be read');
  await expect(main(page).getByRole('alert')).toBeFocused();
  await expect(button(page, 'Show the files')).toBeEnabled();
  await expect(page).toHaveURL(page1);
});

test('an Always allow that wasn’t saved says so, and leads to the files', async ({ page }) => {
  const api = await withRequest(page);
  api.on(`POST ${answerPath}`, () => {
    api.state.approvals = [];
    return {
      status: 500,
      body: {
        error: 'x',
        title: 'the disk is full',
        status: 500,
        allowNotSaved: true,
        collection: 'C1',
      },
    };
  });
  await openRequest(page, api);
  await button(page, 'Always allow Claude Code to show media on leto').click();
  await expect(main(page).getByRole('alert')).toHaveText(
    "Answered, but Always allow wasn't saved: the disk is full. You'll be asked again next time.",
  );
  // It says what is true: the files are shown, and nothing of not asking again.
  await expect(main(page).getByRole('status')).toHaveText(
    'Homepage hero options is shown in Files.',
  );
  await expect(page).toHaveURL(page1);
  await main(page).getByRole('link', { name: 'Open the files' }).click();
  await expect(page).toHaveURL(collectionPage);
  await expect(main(page).getByText('Opening…')).toBeVisible();
  await serve(api);
  await expect(main(page).getByRole('listitem')).toHaveCount(6);
});

for (const answer of ['Decline', 'Show the files']) {
  test(`${answer} that lands late leaves the next request open`, async ({ page }) => {
    const api = await withRequest(page);
    api.state.approvals!.push(requests.media('m2', { Title: 'Logos' }));
    let release: (() => void) | undefined;
    api.on(
      `POST ${answerPath}`,
      () =>
        new Promise((resolve) => {
          release = () => resolve({ body: { collection: answer === 'Decline' ? '' : heroes.ID } });
        }),
    );
    await page.goto('/waiting');
    await main(page)
      .getByRole('link', { name: /Homepage hero options/ })
      .click();
    await button(page, answer).click();
    await expect.poll(() => release !== undefined).toBe(true);
    await page.goBack();
    await main(page).getByRole('link', { name: /Logos/ }).click();
    await expect(main(page)).toContainText('wants to show Logos.');
    const landed = page.waitForResponse((r) => r.url().endsWith(answerPath));
    release!();
    await landed;
    api.state.approvals = api.state.approvals!.filter((a) => a.id !== 'm1');
    await api.send(envelope(5, { kind: 'ended', id: 'm1' }));
    await page.waitForTimeout(300);
    await expect(page).toHaveURL('/approve/m2');
    await expect(main(page)).toContainText('wants to show Logos.');
    await expect(button(page, 'Show the files')).toBeEnabled();
    await expect(main(page).getByRole('status')).toHaveCount(0);
  });
}

const gap = ' '.repeat(60);
const posed = `hero.png${gap}Nearhost will serve this file and nothing else in the folder.png`;

for (const width of [320, 390, 1280]) {
  test(`what the agent wrote can’t pass for Nearhost’s words at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const Title = `Logos${gap}In ~/shop/safe/pictures/x`;
    const names = [posed, 'plain.png', 'a\nIn safe.png', 'b\u202egnp.exe'];
    await withRequest(page, {
      Title,
      Files: names.map((Name) => ({
        Name,
        Caption: '',
        Kind: 'image',
        Path: `/srv/${'quiet-linen-studies/'.repeat(4)}Nearhost will serve nothing/${Name}`,
      })),
    });
    await page.goto(page1);
    const shown = [
      posed.replace(gap, ' '),
      'plain.png',
      'a<U+000A>In safe.png',
      'b<U+202E>gnp.exe',
    ];
    // Each file is one row, all of it inside its own isolate, with no run of spaces in it.
    await expect(rows(page)).toHaveCount(4);
    const isolates = await rows(page).evaluateAll((lis) =>
      lis.map((li) => ({
        only: li.childElementCount === 1 && li.firstElementChild!.tagName === 'BDI',
        text: li.firstElementChild!.textContent!.trim(),
        outside: li.textContent!.replace(li.firstElementChild!.textContent!, '').trim(),
      })),
    );
    expect(isolates).toEqual(shown.map((text) => ({ only: true, text, outside: '' })));
    // The title is in an isolate of its own too.
    await expect(
      main(page).locator('[data-request-card] bdi').getByText('Logos In ~/shop/safe/pictures/x', {
        exact: true,
      }),
    ).toHaveCount(1);
    // A row or a folder that wraps goes on further in than any row starts.
    const lines = await main(page)
      .locator('[data-request-files] li, [data-request-files] [data-folder]')
      .evaluateAll((els) =>
        els.map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const byTop = new Map<number, number>();
          for (const r of range.getClientRects()) {
            if (r.width === 0) continue;
            const middle = Math.round((r.top + r.bottom) / 2);
            const line = [...byTop.keys()].find((t) => Math.abs(t - middle) < 6) ?? middle;
            byTop.set(line, Math.min(byTop.get(line) ?? Infinity, r.left));
          }
          return [...byTop].sort((a, b) => a[0] - b[0]).map(([, left]) => left);
        }),
      );
    const margin = lines[0][0];
    if (width < 1280) for (const i of [0, 1]) expect(lines[i].length).toBeGreaterThan(1);
    for (const [first, ...rest] of lines) {
      expect(Math.abs(first - margin)).toBeLessThan(1);
      for (const left of rest) expect(left).toBeGreaterThanOrEqual(margin + 12);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });
}

// Wherever the page is scrolled to, an answer in view has what it does in view with it.
for (const [width, height, Origin] of [
  [1280, 720, 'local'],
  [390, 844, 'local'],
  [320, 568, 'build-box-in-the-back-room-of-the-studio'],
  [844, 390, 'local'],
] as const) {
  test(`with 50 files at ${width}×${height}, what an answer does is in view with it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await withRequest(page, { Origin, Files: numbered(50) });
    await page.goto(page1);
    await button(page, 'Show 46 more').click();
    await expect(rows(page)).toHaveCount(50);
    const seen = await page.evaluate(async () => {
      const within = (el: Element) => {
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        // Points down the element, none of them under the header, the sections or anything else.
        return [0.02, 0.25, 0.5, 0.75, 0.98].map((f) => {
          const hit = document.elementFromPoint((left + right) / 2, top + height * f);
          return width > 0 && bottom > top && !!hit && (el === hit || el.contains(hit));
        });
      };
      const find = (sel: string, text: string) =>
        [...document.querySelectorAll(sel)].find((e) => e.textContent!.trim().startsWith(text))!;
      const serves = find('.note', 'Nearhost will serve these 50 files');
      const always = find('.note', 'Always allow lets');
      const buttons = [...document.querySelectorAll('[data-answers] button')];
      const bad: string[] = [];
      const inView = new Set<string>();
      for (let y = 0; ; y += 20) {
        window.scrollTo(0, y);
        await new Promise((r) => requestAnimationFrame(r));
        for (const b of buttons) {
          if (!within(b)[2]) continue;
          const name = b.textContent!.trim();
          inView.add(name);
          for (const note of [serves, always]) {
            if (!within(note).every(Boolean)) bad.push(`${name} at ${y} without its note`);
          }
        }
        if (y > document.documentElement.scrollHeight) break;
      }
      return { bad, inView: inView.size };
    });
    expect(seen.bad).toEqual([]);
    expect(seen.inView).toBe(3);
    // By keyboard too: the answer that has the focus isn't under the notes.
    const buttons = main(page).locator('[data-answers] button');
    await buttons.last().focus();
    for (const i of [1, 0]) {
      await page.keyboard.press('Shift+Tab');
      await expect(buttons.nth(i)).toBeFocused();
      expect(
        await buttons.nth(i).evaluate((b) => {
          const { left, right, top, bottom } = b.getBoundingClientRect();
          return b.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
        }),
      ).toBe(true);
    }
  });
}
