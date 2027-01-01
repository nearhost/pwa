import { expect, test, type Page } from './test.js';
import { settled } from './answers.js';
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
  await expect(rows(page).nth(4)).toHaveCSS('outline-style', 'solid');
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
    await settled(page);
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
  await settled(page);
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
  await settled(page);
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
  await settled(page);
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
  await settled(page);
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
  await settled(page);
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
    await settled(page);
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

const longServer = 'build-box-in-the-back-room-of-the-studio';

/** Opens the request with its 50 files listed, in a tab or as the installed app. */
async function openFifty(page: Page, installed: boolean, Origin: string) {
  if (installed) {
    // As tests/shell.spec.ts does: the app asks matchMedia whether it is installed.
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query: string) =>
        /display-mode:\s*standalone/.test(query)
          ? Object.defineProperties(real('all'), {
              matches: { value: true },
              media: { value: query },
            })
          : real(query);
    });
  }
  const api = await withRequest(page, { Origin, Files: numbered(50) });
  await page.goto(page1);
  await button(page, 'Show 46 more').click();
  await expect(rows(page)).toHaveCount(50);
  return api;
}

const answerButtons = (page: Page) => main(page).locator('[data-answers] button');

/** Whether all of el shows: nothing over it, and none of it outside the window. */
const wholly = `(el) => {
  const r = el.getBoundingClientRect();
  return [0.02, 0.25, 0.5, 0.75, 0.98].every((f) => {
    const hit = document.elementFromPoint((r.left + r.right) / 2, r.top + r.height * f);
    return !!hit && el.contains(hit);
  });
}`;

/**
 * Scrolls through the page: which answers were wholly in view with their own note, and without.
 * What is where is known at once after a scroll, sticky parts too, so the page is drawn only now
 * and then: each of these some 500 steps drawn takes a busy machine half a minute.
 */
async function scrollThrough(page: Page) {
  return page.evaluate(async (source) => {
    const shows = eval(source) as (el: Element) => boolean;
    const buttons = [...document.querySelectorAll('[data-answers] button')];
    const both = new Set<number>();
    const alone = new Set<number>();
    for (let y = 0; y <= document.documentElement.scrollHeight; y += 5) {
      window.scrollTo(0, y);
      if (y % 100 === 0) await new Promise((r) => requestAnimationFrame(r));
      buttons.forEach((b, i) => {
        if (!shows(b)) return;
        const id = b.getAttribute('aria-describedby')!.split(' ').at(-1)!;
        (shows(document.getElementById(id)!) ? both : alone).add(i);
      });
    }
    return { both: [...both].sort(), alone: [...alone].sort() };
  }, wholly);
}

/** Safari's Tab goes to buttons too only with Option, unless its settings say otherwise. */
const tabKey = (browserName: string, key: string) =>
  browserName === 'webkit' ? `Alt+${key}` : key;

for (const [width, height, installed] of [
  [667, 375, true],
  [844, 390, true],
  [932, 430, true],
  [320, 568, true],
  [375, 667, true],
  [390, 844, true],
  [667, 375, false],
  [1280, 720, false],
] as const) {
  for (const Origin of ['local', longServer]) {
    const where = `${installed ? 'installed' : 'in a tab'} at ${width}×${height}, on ${Origin === 'local' ? 'leto' : 'a long name'}`;
    test(`with 50 files ${where}, each answer shows with what it does`, async ({
      page,
      browserName,
    }) => {
      await page.setViewportSize({ width, height });
      await openFifty(page, installed, Origin);
      await expect(answerButtons(page)).toHaveCount(3);
      const seen = await scrollThrough(page);
      expect(seen.both).toEqual([0, 1, 2]);
      // Where the notes stick, no answer is ever in view without its note.
      if ((await main(page).locator('.decide.stick').count()) > 0) expect(seen.alone).toEqual([]);

      // By keyboard, back from the end and forward from the list.
      await page.evaluate(() => window.scrollTo(0, 0));
      await answerButtons(page).last().focus();
      for (const [i, key] of [
        [2, ''],
        [1, 'Shift+Tab'],
        [0, 'Shift+Tab'],
        [1, 'Tab'],
        [2, 'Tab'],
      ] as const) {
        if (key) await page.keyboard.press(tabKey(browserName, key));
        await expect(answerButtons(page).nth(i)).toBeFocused();
        await expect
          .poll(() =>
            answerButtons(page)
              .nth(i)
              .evaluate((el, source) => (eval(source) as (el: Element) => boolean)(el), wholly),
          )
          .toBe(true);
      }
    });
  }
}

test('at 400% zoom each answer can still be seen, and shows when it takes the focus', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await openFifty(page, false, 'local');
  const seen = await scrollThrough(page);
  expect([...new Set([...seen.both, ...seen.alone])].sort()).toEqual([0, 1, 2]);
  await answerButtons(page).last().focus();
  for (const i of [1, 0]) {
    await page.keyboard.press(tabKey(browserName, 'Shift+Tab'));
    await expect(answerButtons(page).nth(i)).toBeFocused();
    expect(
      await answerButtons(page)
        .nth(i)
        .evaluate((el, source) => (eval(source) as (el: Element) => boolean)(el), wholly),
    ).toBe(true);
  }
});

test('the notes stick only while they fit, and an answer keeps the focus as that changes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFifty(page, true, 'local');
  const sticks = main(page).locator('.decide.stick');
  const texts = () =>
    main(page).locator('.decide').locator('[data-note], button').allTextContents();
  await expect(sticks).toHaveCount(1);
  expect((await texts()).map((t) => t.trim().slice(0, 12))).toEqual([
    'Nearhost wil',
    'Always allow',
    'Show the fil',
    'Decline',
    'Always allow',
  ]);
  const always = answerButtons(page).last();
  await always.focus();

  // The phone turned on its side: each note is above its own answer.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(sticks).toHaveCount(0);
  await expect(always).toBeFocused();
  expect((await texts()).map((t) => t.trim().slice(0, 12))).toEqual([
    'Nearhost wil',
    'Show the fil',
    'Decline',
    'Always allow',
    'Always allow',
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sticks).toHaveCount(1);
  await expect(always).toBeFocused();

  // Larger text does the same with the window as it was.
  const larger = await page.addStyleTag({ content: '.note { font-size: 40px !important }' });
  await expect(sticks).toHaveCount(0);
  await expect(always).toBeFocused();
  await larger.evaluate((el) => (el as Element).remove());
  await expect(sticks).toHaveCount(1);
});

/** Whether the element shows whole, by hit test. */
const showsWhole = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((el, source) => (eval(source) as (el: Element) => boolean)(el), wholly);

for (const [i, name, note] of [
  [1, 'Decline', '#note-0'],
  [2, 'Always allow', '#note-1'],
] as const) {
  test(`${name}, focused as the phone is turned, stays in view with its note`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFifty(page, true, 'local');
    await expect(main(page).locator('.decide.stick')).toHaveCount(1);
    await answerButtons(page).nth(i).focus();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(main(page).locator('.decide.stick')).toHaveCount(0);
    await expect(answerButtons(page).nth(i)).toBeFocused();
    await expect.poll(() => showsWhole(page, '[data-answers] button:focus')).toBe(true);
    await expect.poll(() => showsWhole(page, note)).toBe(true);
  });
}

for (const Origin of ['local', longServer]) {
  test(`Decline brings its note into view on a small phone, on ${Origin}`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openFifty(page, true, Origin);
    await answerButtons(page).last().focus();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.keyboard.press(tabKey(browserName, 'Shift+Tab'));
    await expect(answerButtons(page).nth(1)).toBeFocused();
    await expect.poll(() => showsWhole(page, '[data-answers] button:focus')).toBe(true);
    await expect.poll(() => showsWhole(page, '#note-0')).toBe(true);
  });
}

test('a press as the answers move does nothing and says so, and one after does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await openFifty(page, true, 'local');
  api.on(`POST ${answerPath}`, () => ({ body: { collection: '' } }));
  await expect(main(page).locator('.decide.stick')).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settled(page);
  // The moment they have moved, a click as a finger's on each answer: the first counted would send.
  await page.evaluate(() => {
    const decide = document.querySelector('.decide')!;
    const buttons = [...decide.querySelectorAll<HTMLButtonElement>('[data-answers] button')];
    const w = window as { __pressed?: number };
    new MutationObserver((_, seen) => {
      seen.disconnect();
      for (const b of buttons) {
        const init = { bubbles: true, cancelable: true, detail: 1 };
        b.dispatchEvent(new PointerEvent('pointerdown', init));
        b.dispatchEvent(new MouseEvent('click', init));
      }
      w.__pressed = buttons.filter((b) => !b.disabled).length;
    }).observe(decide, { attributes: true, attributeFilter: ['class'] });
  });
  await page.setViewportSize({ width: 390, height: 400 });
  await page.waitForFunction(() => (window as { __pressed?: number }).__pressed !== undefined);
  // They look and act as answers still: none is off.
  expect(await page.evaluate(() => (window as { __pressed?: number }).__pressed)).toBe(3);
  await expect(page.getByRole('alert')).toContainText('The answers had just moved');
  expect(answers(api)).toEqual([]);
  await settled(page);
  await button(page, 'Decline').click();
  await expect(main(page).getByRole('status')).toHaveText('Declined. Claude Code was told no.');
  expect(answers(api)).toEqual([{ answer: 'no' }]);
});

test('an answer can be pressed as soon as the request shows', async ({ page }) => {
  const api = await withRequest(page);
  api.on(`POST ${answerPath}`, () => ({ body: { collection: '' } }));
  await page.goto(page1);
  await page.waitForFunction(
    () => {
      const b = document.querySelectorAll<HTMLButtonElement>('.decide [data-answers] button')[1];
      if (!b || b.disabled) return false;
      b.click();
      return true;
    },
    undefined,
    { polling: 'raf' },
  );
  await expect(main(page).getByRole('status')).toHaveText('Declined. Claude Code was told no.');
  expect(answers(api)).toEqual([{ answer: 'no' }]);
});

for (const [kind, approval] of [
  ['media', requests.media('m1')],
  ['a document', requests.doc('m1')],
] as const) {
  test(`the notes of ${kind} stay the same elements as the state changes`, async ({ page }) => {
    const api = await fakeApi(page, { state: { ...canvas, approvals: [approval] } });
    await page.goto(page1);
    await expect(main(page).locator('[data-note]')).toHaveCount(2);
    await page.evaluate(() => {
      (window as { __notes?: Element[] }).__notes = [...document.querySelectorAll('[data-note]')];
    });
    const read = page.waitForResponse((r) => r.url().endsWith('/api/v1/state'));
    api.state.approvals = structuredClone([approval]);
    await api.send(envelope(5, { kind: 'config' }));
    await read;
    await page.waitForTimeout(200);
    expect(
      await page.evaluate(() => {
        const now = [...document.querySelectorAll('[data-note]')];
        const then = (window as { __notes?: Element[] }).__notes!;
        return now.length === then.length && now.every((n, i) => n === then[i]);
      }),
    ).toBe(true);
  });
}

test('no size of window makes the notes go back and forth', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await withRequest(page, { Files: numbered(1), Origin: longServer });
  await page.goto(page1);
  await expect(answerButtons(page)).toHaveCount(3);
  expect(api.requests.length).toBeGreaterThan(0);
  const changes = async () =>
    page.evaluate(async () => {
      const decide = document.querySelector('.decide')!;
      let n = 0;
      const seen = new MutationObserver((all) => (n += all.length));
      seen.observe(decide, { attributes: true, attributeFilter: ['class'] });
      for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
      seen.disconnect();
      return n;
    });
  for (let height = 320; height <= 760; height += 20) {
    await page.setViewportSize({ width: 390, height });
    expect(await changes(), `at ${height}`).toBeLessThanOrEqual(1);
  }
});

test('each answer is described by what it does', async ({ page }) => {
  await withRequest(page);
  await page.goto(page1);
  const serves = 'Nearhost will serve these 6 files and nothing else in the folder.';
  await expect(button(page, 'Show the files')).toHaveAccessibleDescription(serves);
  await expect(button(page, 'Decline')).toHaveAccessibleDescription(serves);
  await expect(
    button(page, 'Always allow Claude Code to show media on leto'),
  ).toHaveAccessibleDescription(/^Always allow lets Claude Code on leto show any image/);
});

test('Always allow on a core that opens links itself says what it may do now', async ({ page }) => {
  const api = await withRequest(page, {}, { opensLinks: true });
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await button(page, 'Always allow Claude Code to show media on leto').click();
  await expect(main(page).getByRole('status')).toHaveText(
    'Homepage hero options is shown in Files. Claude Code on leto can show images, video and audio without asking.',
  );
  await expect(page).toHaveURL(page1);
});

test('a double tap on an answer sends one', async ({ page }) => {
  const api = await withRequest(page);
  servesOnAnswer(api);
  await openRequest(page, api);
  await settled(page);
  await button(page, 'Show the files').dblclick();
  await expect(page).toHaveURL(collectionPage);
  expect(answers(api)).toEqual([{ answer: 'yes' }]);
});

test('files that aren’t served aren’t opening after a reload', async ({ page }) => {
  const api = await withRequest(page);
  servesOnAnswer(api, { late: true });
  await openRequest(page, api);
  await settled(page);
  await button(page, 'Show the files').click();
  await expect(main(page).getByText('Opening…')).toBeVisible();
  await page.reload();
  // Well inside the five seconds that Opening… lasts.
  await expect(main(page).getByText(notServed)).toBeVisible({ timeout: 2500 });
  await expect(main(page).getByText('Opening…')).toHaveCount(0);
});

test('a request that ends before its answer is answered stays until it is', async ({ page }) => {
  const api = await withRequest(page);
  let release: (() => void) | undefined;
  api.on(`POST ${answerPath}`, () => {
    api.state.approvals = [];
    return new Promise((resolve) => {
      release = () => resolve({ body: { collection: '' } });
    });
  });
  await openRequest(page, api);
  const saw = await watchFor(page, 'no longer waiting');
  await settled(page);
  await button(page, 'Decline').click();
  await expect.poll(() => release !== undefined).toBe(true);
  await api.send(envelope(5, { kind: 'ended', id: 'm1' }));
  await page.waitForTimeout(300);
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Show 6 files?');
  await expect(main(page).getByText('Sending…')).toBeVisible();
  release!();
  await expect(main(page).getByRole('status')).toHaveText('Declined. Claude Code was told no.');
  expect(await saw()).toBe(false);
});

test('a request answered elsewhere says so', async ({ page }) => {
  const api = await withRequest(page);
  await openRequest(page, api);
  api.state.approvals = [];
  await api.send(envelope(5, { kind: 'ended', id: 'm1' }));
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(
    'This request is no longer waiting',
  );
  await expect(main(page)).toContainText('it was answered elsewhere');
});
