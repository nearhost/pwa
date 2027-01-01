import { expect, test, type Page } from './test.js';
import type { Locator, Route } from '@playwright/test';
import { envelope, fakeApi, type FakeApi, type FakeApiOptions } from './fake-api.js';
import { heroes, requests } from './fixtures.js';
import { schemes, sizes } from './sizes.js';
import type { State } from '../src/lib/api/types.js';

type Collection = NonNullable<State['media']>[number];
type MediaFile = Collection['Files'][number];

const [linen, stack, split, type, demo, sound] = heroes.Files;
const file = (like: MediaFile, Name: string, Caption = ''): MediaFile => ({
  ...like,
  Name,
  Caption,
  Path: `/Users/ecs/Code/storefront/${Name}`,
});
const copies = (like: MediaFile, n: number) =>
  Array.from({ length: n }, (_, i) => file(like, `${i + 1}-${like.Name}`));
const collection = (Files: MediaFile[], over: Partial<Collection> = {}): Collection => ({
  ...heroes,
  Files,
  ...over,
});

const main = (page: Page) => page.locator('main');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const stage = (page: Page) => main(page).locator('.stage');
const strip = (page: Page) => main(page).getByRole('navigation', { name: 'Files' });
const thumbs = (page: Page) => strip(page).getByRole('link');
/** What is read out as it changes. */
const said = (page: Page) => main(page).locator('p.visually-hidden[role=status]');
const grid = (page: Page) => main(page).getByRole('list', { name: 'Files' });
const next = (page: Page) => stage(page).getByRole('button', { name: 'Next file' });
const previous = (page: Page) => stage(page).getByRole('button', { name: 'Previous file' });
const at = (n: number) => new RegExp(`/files/m/C1/${n}$`);
const onCollection = /\/files\/m\/C1$/;

interface Asked {
  method: string;
  path: string;
  query: string;
  /** Whether the browser gave it up. */
  ended: boolean;
}
type Answer = (route: Route) => Promise<void>;

/** Serves a set. What is asked of it is in asked; a test may answer a file, by name, its own way. */
async function serve(page: Page, set: Collection = heroes, opts: FakeApiOptions = {}) {
  const api = await fakeApi(page, { ...opts, state: { media: [set], ...opts.state } });
  const asked: Asked[] = [];
  const answers = new Map<string, Answer>();
  await page.route(/\/d\/C1\//, async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    const entry = { method: request.method(), path: pathname, query: search, ended: false };
    asked.push(entry);
    page.on('requestfailed', (r) => void (r === request && (entry.ended = true)));
    const answer = answers.get(decodeURIComponent(pathname.split('/').at(-1)!));
    await (answer ? answer(route) : route.fallback());
  });
  const askedFor = (name: string, method = 'GET') =>
    asked.filter((r) => r.method === method && r.path.endsWith(`/${encodeURIComponent(name)}`));
  return { api, asked, askedFor, answers };
}

/** Holds a file's answer; the function it gives lets it go. */
function hold(answers: Map<string, Answer>, name: string): () => void {
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  answers.set(name, async (route) => {
    await held;
    await route.fallback().catch(() => {});
  });
  return go;
}

const attached = (api: FakeApi) => expect.poll(() => api.streams()).toBeGreaterThan(0);

/** The set comes again: its files have new addresses. */
async function showAgain(api: FakeApi, set: Collection, seq = 2) {
  api.state.media = [{ ...set, Opened: `2026-11-27T14:${20 + seq}:00Z` }];
  await api.send(envelope(seq, { kind: 'config' }));
}

const width = (img: Locator) => img.evaluate((i: HTMLImageElement) => i.naturalWidth);
const pictured = (img: Locator, w = 640) => expect.poll(() => width(img)).toBe(w);

async function fits(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

/** Standalone is emulated where the app reads it, as in shell.spec.ts. */
async function installed(page: Page) {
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

type Step = [x: number, y: number];

/**
 * Fingers on a target, each from a place to another, from its middle in px. Chromium takes real
 * touches; elsewhere the page gets the pointer events that such touches make.
 */
async function touch(
  page: Page,
  target: Locator,
  fingers: [Step, Step][],
  steps = 5,
  real = page.context().browser()!.browserType().name() === 'chromium',
) {
  const box = (await target.boundingBox())!;
  const places = (t: number) =>
    fingers.map(([[x0, y0], [x1, y1]], id) => ({
      id,
      x: box.x + box.width / 2 + x0 + (x1 - x0) * t,
      y: box.y + box.height / 2 + y0 + (y1 - y0) * t,
    }));
  if (real) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: object[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints } as never);
    await send('touchStart', places(0));
    for (let i = 1; i <= steps; i++) await send('touchMove', places(i / steps));
    await send('touchEnd', []);
    await cdp.detach();
    return;
  }
  const all = Array.from({ length: steps + 1 }, (_, i) => places(i / (steps || 1)));
  await page.evaluate((all) => {
    const on = new Map(all[0].map(({ id, x, y }) => [id, document.elementFromPoint(x, y)!]));
    const tell = (type: string, { id, x, y }: (typeof all)[0][0]) =>
      on.get(id)!.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id + 10,
          pointerType: 'touch',
          isPrimary: id === 0,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
    for (const p of all[0]) tell('pointerdown', p);
    for (const points of all.slice(1)) for (const p of points) tell('pointermove', p);
    for (const p of all.at(-1)!) tell('pointerup', p);
  }, all);
}
const swipe = (page: Page, target: Locator, by: number, [x, y]: Step = [0, 0]) =>
  touch(page, target, [
    [
      [x - by / 2, y],
      [x + by / 2, y],
    ],
  ]);

/** Two taps of a finger, as quick however slow the machine is. */
async function tapTwice(page: Page, target: Locator, [x, y]: Step = [0, 0]) {
  const box = (await target.boundingBox())!;
  await page.evaluate(
    ([clientX, clientY]) => {
      const on = document.elementFromPoint(clientX, clientY)!;
      for (const type of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup'])
        on.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 10,
            pointerType: 'touch',
            isPrimary: true,
            clientX,
            clientY,
            bubbles: true,
            cancelable: true,
          }),
        );
    },
    [box.x + box.width / 2 + x, box.y + box.height / 2 + y],
  );
}

/** Waits until what moves in the stage is where it goes. */
const still = (page: Page) =>
  expect.poll(() => stage(page).evaluate((s) => s.getAnimations({ subtree: true }).length)).toBe(0);

/** Waits until nothing more is asked for. */
async function quiet(asked: Asked[], busy = () => false) {
  let was = -1;
  await expect
    .poll(
      () => {
        const same = asked.length === was && !busy();
        was = asked.length;
        return same;
      },
      { intervals: [600] },
    )
    .toBe(true);
}

/** How much larger the picture is drawn than its place. */
const zoom = (page: Page) =>
  stage(page)
    .getByRole('img')
    .evaluate((i: HTMLElement) => i.getBoundingClientRect().width / i.offsetWidth);

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('one file, with where it is in the set, and the strip', async ({ page }) => {
        await serve(page);
        await page.goto('/files/m/C1/2');
        await expect(heading(page)).toHaveText('Stacked blankets');
        await expect(main(page).getByText('hero-stack.jpg', { exact: true })).toBeVisible();
        await expect(main(page).getByText('2 of 6', { exact: true })).toBeVisible();
        const img = stage(page).getByRole('img', { name: 'Stacked blankets' });
        await pictured(img);
        const box = (await img.boundingBox())!;
        expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
        await expect(thumbs(page)).toHaveCount(6);
        await expect(strip(page).locator('[aria-current]')).toHaveAccessibleName(
          'Stacked blankets',
        );
        const phone = size.name === 'phone portrait';
        await expect(next(page)).toHaveCount(phone ? 0 : 1);
        await expect(previous(page)).toHaveCount(phone ? 0 : 1);
        if (phone) expect(box.width).toBe(390);
        for (const control of await main(page).locator('button, a').all()) {
          const { width, height } = (await control.boundingBox())!;
          expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
        }
        await fits(page);
      });
    });
  }
}

test('the arrow keys, the buttons and the strip move, and nothing is past the ends', async ({
  page,
}) => {
  await serve(page);
  await page.goto('/files/m/C1/2');
  await expect(heading(page)).toHaveText('Stacked blankets');
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(at(3));
  await expect(heading(page)).toHaveText('Split with a cushion');
  await expect(main(page).getByText('3 of 6', { exact: true })).toBeVisible();
  await expect(said(page)).toHaveText('3 of 6, Split with a cushion');
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(at(2));
  await previous(page).click();
  await expect(page).toHaveURL(at(1));
  await expect(previous(page)).toBeDisabled();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  await expect(page).toHaveURL(at(1));
  // The keyboard stays on the button, which goes on being there.
  await next(page).focus();
  for (const n of [2, 3, 4, 5, 6]) {
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(at(n));
  }
  await expect(next(page)).toBeDisabled();
  await expect(next(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  await expect(page).toHaveURL(at(6));
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(at(5));
  await thumbs(page).nth(3).click();
  await expect(page).toHaveURL(at(4));
  await expect(heading(page)).toHaveText('Type only');
  // Not the browser's own keys.
  await page.keyboard.press('Shift+ArrowLeft');
  await page.waitForTimeout(100);
  await expect(page).toHaveURL(at(4));
});

test('keys pressed faster than the pages come count, each of them', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1/1');
  await expect(heading(page)).toHaveText('Linen, full width');
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++)
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
  });
  await expect(page).toHaveURL(at(4));
});

for (const how of ['Back', 'Escape', 'the link'] as const) {
  test(`${how} leads to the collection, once, with the file last looked at`, async ({
    page,
    browserName,
  }) => {
    await serve(page);
    await page.goto('/files');
    await page.locator('a[href="/files/m/C1"]').first().click();
    await grid(page)
      .getByRole('link', { name: /^Stacked/ })
      .click();
    await expect(page).toHaveURL(at(2));
    for (const n of [3, 4]) {
      await page.keyboard.press('ArrowRight');
      await expect(page).toHaveURL(at(n));
    }
    if (how === 'Back') await page.goBack();
    else if (how === 'Escape') await page.keyboard.press('Escape');
    else await main(page).getByRole('link', { name: 'Back to Homepage hero options' }).click();
    await expect(page).toHaveURL(onCollection);
    await expect(grid(page).getByRole('link', { name: /^Type only/ })).toBeFocused();
    // It is the entry it was, not another.
    if (browserName !== 'webkit' || how !== 'Back') {
      await page.goBack();
      await expect(page).toHaveURL(/\/files$/);
    }
  });
}

test('opened from a link, Escape leads to the collection too, and not back again', async ({
  page,
}) => {
  await serve(page);
  await page.goto('/files');
  await page.goto('/files/m/C1/3');
  await expect(heading(page)).toHaveText('Split with a cushion');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(onCollection);
  await expect(grid(page).getByRole('link', { name: /^Split/ })).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/files$/);
});

test('the collection is where it was scrolled to, or further for the file last looked at', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page, collection(copies(linen, 30)));
  await page.goto('/files/m/C1');
  const tile = (n: number) =>
    grid(page).getByRole('link', { name: `${n}-hero-linen.jpg`, exact: true });
  await expect(async () => {
    await grid(page).evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
    expect(await grid(page).getByRole('listitem').count()).toBeGreaterThan(10);
  }).toPass();
  await grid(page).evaluate((ul) => ul.scrollTo(0, 1500));
  await page.waitForTimeout(300);
  const top = () => grid(page).evaluate((ul) => ul.scrollTop);
  expect(await top()).toBe(1500);
  const inView = async () => {
    for (let n = 1; ; n++) {
      const box = (await tile(n).boundingBox())!;
      if (box.y > 200) return n;
    }
  };
  const first = await inView();
  await tile(first).click();
  await expect(page).toHaveURL(at(first));
  await page.keyboard.press('Escape');
  await expect(tile(first)).toBeFocused();
  expect(await top()).toBe(1500);

  // Much further on, past what the page had shown.
  await tile(first).click();
  await thumbs(page).nth(27).click();
  await expect(page).toHaveURL(at(28));
  await pictured(stage(page).getByRole('img'));
  await page.goBack();
  await expect(tile(28)).toBeFocused();
  await expect(tile(28)).toBeInViewport({ ratio: 0.95 });
  await pictured(tile(28).locator('img'));

  // From elsewhere it starts at the top.
  await main(page).getByRole('link', { name: 'Back to files' }).click();
  await page.locator('a[href="/files/m/C1"]').first().click();
  await expect(tile(1)).toBeVisible();
  await page.waitForTimeout(300);
  expect(await top()).toBe(0);
});

test('a video never plays unasked, and stops and lets go of its request as it is left', async ({
  page,
}) => {
  const { askedFor } = await serve(page);
  await page.goto('/files/m/C1/5');
  const video = stage(page).locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  expect(
    await video.evaluate((v: HTMLVideoElement) => [
      v.paused,
      v.playsInline,
      v.controls,
      v.muted,
      v.autoplay,
    ]),
  ).toEqual([true, true, true, false, false]);
  // Its own shape, the height of the stage.
  const box = (await video.boundingBox())!;
  expect(box.height).toBeGreaterThan(box.width);
  const element = await video.elementHandle();
  await element!.evaluate((v) => (v as HTMLVideoElement).play());
  await page.keyboard.press('ArrowLeft');
  await expect(heading(page)).toHaveText('Type only');
  expect(
    await element!.evaluate((v) => [(v as HTMLVideoElement).paused, v.getAttribute('src')]),
  ).toEqual([true, null]);
  // Nor when it is gone back to.
  const before = askedFor(demo.Name).length;
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => askedFor(demo.Name).length).toBeGreaterThan(before);
  await page.waitForTimeout(300);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
});

test('the arrow keys seek in a player that has the keyboard, and move on without it', async ({
  page,
}) => {
  await serve(page);
  await page.goto('/files/m/C1/6');
  await expect(heading(page)).toHaveText('Order placed sound');
  const seek = stage(page).getByRole('slider');
  await expect(seek).toBeEnabled();
  const audio = stage(page).locator('audio');
  const time = (of: Locator) => of.evaluate((m: HTMLMediaElement) => m.currentTime);
  await seek.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => time(audio)).toBeGreaterThan(0.05);
  const was = await time(audio);
  await stage(page).getByRole('button', { name: 'Play Order placed sound' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => time(audio)).toBeGreaterThan(was);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => time(audio)).toBeCloseTo(was, 1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => time(audio)).toBe(0);
  await expect(page).toHaveURL(at(6));

  await thumbs(page).nth(4).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(at(5));
  const video = stage(page).locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  await video.evaluate((v: HTMLVideoElement) => (v.currentTime = 1));
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => !v.seeking && v.currentTime))
    .toBeCloseTo(1);
  await video.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  await expect(page).toHaveURL(at(5));
  await expect.poll(() => time(video)).toBeGreaterThan(1.01);
});

test.describe('with fingers', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a swipe moves on, and a vertical one or one past the end doesn’t', async ({ page }) => {
    await serve(page);
    await page.goto('/files/m/C1/1');
    const img = stage(page).getByRole('img');
    await pictured(img);
    await swipe(page, img, 140);
    await page.waitForTimeout(150);
    await expect(page).toHaveURL(at(1));
    await swipe(page, img, -140);
    await expect(page).toHaveURL(at(2));
    await pictured(stage(page).getByRole('img', { name: 'Stacked blankets' }));
    await touch(page, img, [
      [
        [0, 90],
        [-60, -90],
      ],
    ]);
    await page.waitForTimeout(150);
    await expect(page).toHaveURL(at(2));
    await swipe(page, img, 140);
    await expect(page).toHaveURL(at(1));
    // Beside the picture too.
    await swipe(page, stage(page), -140, [0, 200]);
    await expect(page).toHaveURL(at(2));
  });

  test('two fingers and two taps zoom, and a zoomed picture is moved, not left', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/files/m/C1/2');
    const img = stage(page).getByRole('img');
    await pictured(img);
    await expect(img).toHaveCSS('touch-action', 'none');
    await expect(stage(page)).not.toHaveCSS('touch-action', 'none');
    await touch(page, img, [
      [
        [-40, 0],
        [-80, 0],
      ],
      [
        [40, 0],
        [80, 0],
      ],
    ]);
    await expect.poll(() => zoom(page)).toBeCloseTo(2, 1);
    await still(page);
    const left = async () => (await img.boundingBox())!.x;
    const before = await left();
    await swipe(page, stage(page), -100);
    await expect.poll(left).toBeCloseTo(before - 100, 0);
    await expect(page).toHaveURL(at(2));
    // No further than its edge.
    for (let i = 0; i < 3; i++) await swipe(page, stage(page), -300);
    await expect.poll(left).toBeCloseTo(-390, 0);
    await expect(page).toHaveURL(at(2));

    await tapTwice(page, stage(page));
    await expect.poll(() => zoom(page)).toBe(1);
    await tapTwice(page, img, [50, 20]);
    await expect.poll(() => zoom(page)).toBeCloseTo(2.5, 1);
    // The next starts whole.
    await page.keyboard.press('ArrowRight');
    await pictured(stage(page).getByRole('img', { name: 'Split with a cushion' }));
    expect(await zoom(page)).toBe(1);
  });

  test('a swipe over a video moves on, but not one that starts on its controls', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/files/m/C1/5');
    const video = stage(page).locator('video');
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
      .toBeGreaterThan(0);
    const { height } = (await video.boundingBox())!;
    // Chromium's own controls keep their touches from the page, so these are made up.
    const along = (fromBottom: number): [Step, Step][] => [
      [
        [60, height / 2 - fromBottom],
        [-60, height / 2 - fromBottom],
      ],
    ];
    await touch(page, video, along(70), 5, false);
    await page.waitForTimeout(200);
    await expect(page).toHaveURL(at(5));
    await touch(page, video, along(75), 5, false);
    await expect(page).toHaveURL(at(6));
    await page.keyboard.press('ArrowLeft');
    await expect(page).toHaveURL(at(5));
    await swipe(page, video, -140);
    await expect(page).toHaveURL(at(6));
    // Two taps on what can't be zoomed leave it to swipes.
    await tapTwice(page, stage(page), [0, 150]);
    await swipe(page, stage(page), 140, [0, 150]);
    await expect(page).toHaveURL(at(5));
  });
});

test('a mouse moves a zoomed picture about, and never leaves it', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1/2');
  const img = stage(page).getByRole('img');
  await pictured(img);
  const drag = async (by: number) => {
    const { x, y, width, height } = (await stage(page).boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + by, y + height / 2, { steps: 4 });
    await page.mouse.up();
  };
  await drag(-150);
  await page.waitForTimeout(150);
  await expect(page).toHaveURL(at(2));
  // On a slow machine the two clicks may be too far apart to be one double click.
  await expect(async () => {
    if ((await zoom(page)) === 1) await img.dblclick();
    await expect.poll(() => zoom(page), { timeout: 1000 }).toBeCloseTo(2.5, 1);
  }).toPass();
  await still(page);
  const before = (await img.boundingBox())!.x;
  await drag(-80);
  await expect.poll(async () => (await img.boundingBox())!.x).toBeCloseTo(before - 80, 0);
});

test('a sound is in the middle, with the collection’s player', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1/6');
  await expect(stage(page).getByText('0:00 / 0:03')).toBeVisible();
  const card = (await stage(page).locator('.sound').boundingBox())!;
  const around = (await stage(page).boundingBox())!;
  expect(card.x + card.width / 2).toBeCloseTo(around.x + around.width / 2, 0);
  expect(card.y + card.height / 2).toBeCloseTo(around.y + around.height / 2, 0);
  await stage(page).getByRole('button', { name: 'Play Order placed sound' }).click();
  const audio = await stage(page).locator('audio').elementHandle();
  await expect.poll(() => audio!.evaluate((a) => (a as HTMLAudioElement).paused)).toBe(false);
  await thumbs(page).nth(0).click();
  await expect(heading(page)).toHaveText('Linen, full width');
  expect(
    await audio!.evaluate((a) => [(a as HTMLAudioElement).paused, a.getAttribute('src')]),
  ).toEqual([true, null]);
});

test('a problem fills the stage, and the strip still works', async ({ page }) => {
  const { api, asked, askedFor } = await serve(page);
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 404;
  api.mediaStatus['/d/C1/3/hero-split.jpg'] = 500;
  await page.goto('/files/m/C1/2');
  await attached(api);
  const says = stage(page).getByRole('group', { name: 'This file isn’t there any more' });
  await expect(says).toContainText('It was moved or deleted on leto.');
  const [box, around] = [(await says.boundingBox())!, (await stage(page).boundingBox())!];
  expect(box.height).toBeGreaterThan(around.height * 0.9);
  expect(box.width).toBeGreaterThan(around.width * 0.7);
  await expect(said(page)).toHaveText('This file isn’t there any more');

  await page.keyboard.press('ArrowRight');
  const again = stage(page).getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  await quiet(asked);
  await again.focus();
  const count = () => [askedFor(split.Name).length, askedFor(split.Name, 'HEAD').length];
  const [gets, heads] = count();
  await page.keyboard.press('Enter');
  await expect.poll(count).toEqual([gets + 1, heads + 1]);
  await expect(again).toBeFocused();
  api.mediaStatus = {};
  await page.keyboard.press('Enter');
  await pictured(stage(page).getByRole('img'));
  await expect(stage(page)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(at(4));
  await thumbs(page).nth(4).click();
  await expect(stage(page).locator('video')).toBeVisible();
});

test('a file on a server that isn’t connected says so, and is there once it is', async ({
  page,
}) => {
  const box = (status: string) => ({ 'build-box': { status } }) as unknown as State['servers'];
  const { api } = await serve(page, collection([linen], { Server: 'build-box' }), {
    state: { servers: box('disconnected') },
  });
  api.mediaStatus['/d/C1/1/hero-linen.jpg'] = 503;
  await page.goto('/files/m/C1/1');
  await attached(api);
  await expect(stage(page).getByText('build-box isn’t connected')).toBeVisible();
  api.mediaStatus = {};
  api.state.servers = box('connected');
  await api.send(envelope(2, { kind: 'config' }));
  await pictured(stage(page).getByRole('img'));
});

test('the set shown again in another order keeps the file in view', async ({ page }) => {
  const { api, askedFor } = await serve(page);
  await page.goto('/files/m/C1');
  await grid(page)
    .getByRole('link', { name: /^Stacked/ })
    .click();
  await attached(api);
  await pictured(stage(page).getByRole('img'));
  const before = askedFor(stack.Name).length;
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const h1 = document.querySelector('h1')!;
    new MutationObserver(() => seen.push(h1.textContent)).observe(h1, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await showAgain(api, collection([split, linen, stack, type, demo, sound]));
  await expect(page).toHaveURL(at(3));
  await expect(heading(page)).toHaveText('Stacked blankets');
  await expect(strip(page).locator('[aria-current]')).toHaveAccessibleName('Stacked blankets');
  await expect.poll(() => askedFor(stack.Name).length).toBe(before + 1);
  // It was the file in view all along.
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await page.keyboard.press('ArrowLeft');
  await expect(heading(page)).toHaveText('Linen, full width');
  await page.goBack();
  await expect(page).toHaveURL(onCollection);
});

test('a collection that goes says so', async ({ page }) => {
  const { api } = await serve(page);
  await page.goto('/files/m/C1/2');
  await attached(api);
  await expect(heading(page)).toHaveText('Stacked blankets');
  api.state.media = [];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(main(page).getByText('These files aren’t served any more')).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Go to files' })).toHaveAttribute(
    'href',
    '/files',
  );
  await expect(main(page).getByRole('link', { name: 'Open in browser' })).toHaveCount(0);
});

for (const n of ['0', '7', 'x', '1.0', '02']) {
  test(`there is no file ${n}`, async ({ page }) => {
    const { asked } = await serve(page);
    await page.goto(`/files/m/C1/${n}`);
    await expect(main(page).getByText('This file isn’t in the collection')).toBeVisible();
    await expect(heading(page)).toHaveText('Homepage hero options');
    expect(asked).toEqual([]);
    await main(page).getByRole('link', { name: 'Go to the collection' }).click();
    await expect(page).toHaveURL(onCollection);
  });
}

test('an address of a set that isn’t served says so, and one before the state waits for it', async ({
  page,
}) => {
  const { api } = await serve(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  api.on('GET /api/v1/state', async () => {
    await held;
    return { body: api.state };
  });
  await page.goto('/files/m/C1/2');
  await expect(main(page).getByText('Connecting to leto…', { exact: true })).toBeVisible();
  answer();
  await expect(heading(page)).toHaveText('Stacked blankets');
  await page.goto('/files/m/C9/2');
  await expect(main(page).getByText('These files aren’t served any more')).toBeVisible();
});

test('the file in view comes before the strip’s, and each picture is asked for once', async ({
  page,
}) => {
  const { answers, asked, askedFor } = await serve(page);
  const go = hold(answers, stack.Name);
  await page.goto('/files/m/C1/2');
  await expect.poll(() => askedFor(stack.Name).length).toBe(1);
  await page.waitForTimeout(400);
  expect(asked).toHaveLength(1);
  go();
  for (const n of [0, 1, 2, 3]) await pictured(thumbs(page).nth(n).locator('img'));
  for (const { Name } of [linen, stack, split, type]) expect(askedFor(Name)).toHaveLength(1);
  // A still, as in a tile.
  const video = thumbs(page).nth(4).locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  expect(
    await video.evaluate((v: HTMLVideoElement) => [v.paused, v.controls, v.muted, v.preload]),
  ).toEqual([true, false, true, 'metadata']);
  expect(askedFor(sound.Name)).toHaveLength(0);
});

test('moving on ends the request of the file left behind', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit goes on with the request of an image that is gone');
  const { answers, askedFor } = await serve(page);
  hold(answers, stack.Name);
  const go = hold(answers, split.Name);
  await page.goto('/files/m/C1/2');
  await expect.poll(() => askedFor(stack.Name).length).toBe(1);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => askedFor(split.Name).length).toBe(1);
  await expect.poll(() => askedFor(stack.Name)[0].ended).toBe(true);
  await page.waitForTimeout(200);
  expect(askedFor(stack.Name)).toHaveLength(1);
  go();
  await pictured(stage(page).getByRole('img'));
});

test('of fifty pictures only those near the strip’s part in view load, four at once', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const Files = copies(linen, 50);
  const { answers, asked } = await serve(page, collection(Files));
  const now = { asking: 0, most: 0 };
  for (const { Name } of Files)
    answers.set(Name, async (route) => {
      now.most = Math.max(now.most, ++now.asking);
      await new Promise((done) => setTimeout(done, 60));
      now.asking--;
      await route.fallback().catch(() => {});
    });
  await page.goto('/files/m/C1/25');
  await expect(thumbs(page).nth(24)).toBeInViewport({ ratio: 1 });
  await pictured(thumbs(page).nth(24).locator('img'));
  await quiet(asked, () => now.asking > 0);
  const different = () => new Set(asked.map((r) => r.path)).size;
  expect(asked[0].path).toContain('/25-');
  expect(different()).toBeGreaterThan(6);
  expect(different()).toBeLessThan(18);
  expect(now.most).toBeLessThanOrEqual(4);
  await strip(page).evaluate((nav) => nav.scrollTo(0, 0));
  await pictured(thumbs(page).nth(0).locator('img'));
});

test('a file in view that never answers holds the strip up for 20 seconds', async ({ page }) => {
  const { api, answers, asked } = await serve(page);
  hold(answers, stack.Name);
  await page.clock.install({ time: new Date('2026-12-31T12:00:00') });
  await page.clock.pauseAt(new Date('2026-12-31T12:00:01'));
  await page.goto('/files/m/C1/2');
  await attached(api);
  await expect.poll(() => asked.length).toBe(1);
  for (let s = 0; s < 18; s += 6) {
    await page.clock.runFor(6000);
    await api.heartbeat();
    await page.waitForTimeout(50);
  }
  expect(asked).toHaveLength(1);
  await page.clock.runFor(3000);
  await pictured(thumbs(page).nth(0).locator('img'));
});

test('a video that fails as it plays is loaded again where it was, and waits', async ({ page }) => {
  const { askedFor } = await serve(page);
  await page.goto('/files/m/C1/5');
  const video = stage(page).locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  await expect(stage(page).locator('.waits')).toHaveCount(0);
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 1.5;
    v.dispatchEvent(new Event('error'));
  });
  await expect(video).toHaveAttribute('src', /attempt=1/);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(1.5);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  expect(askedFor(demo.Name, 'HEAD')).toHaveLength(1);
});

interface Sharing {
  /** What each share answers, in turn: an error's name, or nothing when it goes well. */
  answers?: (string | undefined)[];
  /** Whether this browser shares files: false is an older one's, without canShare. */
  can?: boolean | 'refuses';
}
async function sharing(page: Page, { answers = [], can = true }: Sharing = {}) {
  await page.addInitScript(
    ({ answers, can }) => {
      const shared: { name: string; type: string; size: number }[] = [];
      const asked: string[] = [];
      Object.assign(window, { shared, asked });
      const define = (name: string, value: unknown) =>
        Object.defineProperty(navigator, name, { configurable: true, value });
      define(
        'canShare',
        can &&
          (({ files }: ShareData) => {
            asked.push(files![0].type);
            return can === true;
          }),
      );
      define('share', async ({ files }: ShareData) => {
        const [{ name, type, size }] = files!;
        shared.push({ name, type, size });
        const error = answers.shift();
        if (error) throw new DOMException('no', error);
      });
    },
    { answers, can },
  );
  return () =>
    page.evaluate(
      () =>
        (window as unknown as { shared: { name: string; type: string; size: number }[] }).shared,
    );
}
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });

for (const can of [false, 'refuses'] as const) {
  test(`there is no Share where the browser ${can ? 'refuses the file' : 'can’t'}`, async ({
    page,
  }) => {
    await sharing(page, { can });
    await serve(page);
    await page.goto('/files/m/C1/5');
    await expect(main(page).getByRole('link', { name: 'Open in browser' })).toBeVisible();
    await expect(button(page, 'Share')).toHaveCount(0);
    if (can)
      expect(await page.evaluate(() => (window as unknown as { asked: string[] }).asked)).toContain(
        'video/mp4',
      );
  });
}

test('Share gets the file and passes it on by its real name', async ({ page }) => {
  const shared = await sharing(page, { answers: [undefined, 'AbortError'] });
  const Name = 'a\u202eb  c.jpg';
  const { answers } = await serve(page, collection([{ ...linen, Name }, stack]));
  await page.goto('/files/m/C1/1');
  await pictured(stage(page).getByRole('img'));
  const go = hold(answers, Name);
  await button(page, 'Share').click();
  await expect(button(page, 'Getting the file…')).toBeVisible();
  expect(await shared()).toEqual([]);
  go();
  await expect(button(page, 'Share')).toBeVisible();
  const [one] = await shared();
  expect(one.name).toBe(Name);
  expect(one.type).toBe('image/jpeg');
  expect(one.size).toBeGreaterThan(1000);
  // Closing the sheet says nothing.
  await button(page, 'Share').click();
  await expect.poll(async () => (await shared()).length).toBe(2);
  await expect(button(page, 'Share')).toBeVisible();
  await expect(main(page).locator('.unshared')).toBeEmpty();
});

test('a download that outlasts the tap asks for another', async ({ page }) => {
  const shared = await sharing(page, { answers: ['NotAllowedError'] });
  const { askedFor } = await serve(page);
  await page.goto('/files/m/C1/2');
  await pictured(stage(page).getByRole('img'));
  await button(page, 'Share').click();
  await expect(button(page, 'Share now')).toBeVisible();
  const before = askedFor(stack.Name).length;
  await button(page, 'Share now').click();
  await expect(button(page, 'Share')).toBeVisible();
  expect(await shared()).toHaveLength(2);
  expect(askedFor(stack.Name)).toHaveLength(before);
  await expect(main(page).locator('.unshared')).toBeEmpty();
});

test('what can’t be shared says why, until the next file', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const shared = await sharing(page, { answers: ['NotAllowedError', 'NotAllowedError'] });
  const { api, answers } = await serve(page);
  await page.goto('/files/m/C1/2');
  await pictured(stage(page).getByRole('img'));
  const why = main(page).locator('.unshared');
  answers.set(stack.Name, (route) =>
    route.fulfill({ headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '200000001' } }),
  );
  await button(page, 'Share').click();
  await expect(why).toHaveText(
    'This file is too large to share from here. Open it in the browser instead.',
  );
  await fits(page);
  expect(await shared()).toEqual([]);
  answers.clear();
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 404;
  await button(page, 'Share').click();
  await expect(why).toHaveText('This file isn’t there any more');
  await page.keyboard.press('ArrowRight');
  await expect(why).toBeEmpty();
  await button(page, 'Share').click();
  await button(page, 'Share now').click();
  await expect(why).toHaveText(
    'This file can’t be shared from here. Open it in the browser instead.',
  );
});

test('a file that is left isn’t shared', async ({ page }) => {
  const shared = await sharing(page);
  const { answers } = await serve(page);
  await page.goto('/files/m/C1/2');
  await pictured(stage(page).getByRole('img'));
  const go = hold(answers, stack.Name);
  await button(page, 'Share').click();
  await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Share')).toBeVisible();
  go();
  await page.waitForTimeout(300);
  expect(await shared()).toEqual([]);
});

test('Open in browser is the file’s own address, in a new tab', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1/2');
  const open = main(page).getByRole('link', { name: 'Open in browser' });
  await expect(open).toHaveAttribute('href', /^\/d\/C1\/2\/hero-stack\.jpg(\?|$)/);
  await expect(open).toHaveAttribute('target', '_blank');
});

test('what an agent wrote shows what it hides', async ({ page }) => {
  await serve(
    page,
    collection([{ ...linen, Name: 'a\u202eb.jpg', Caption: 'c\u200bd' }, stack], {
      Title: 'e\u202ef',
    }),
  );
  await page.goto('/files/m/C1/1');
  await expect(heading(page).locator('bdi')).toHaveText('c<U+200B>d');
  await expect(main(page).locator('bdi', { hasText: 'a<U+202E>b.jpg' })).toBeVisible();
  await expect(stage(page).getByRole('img', { name: 'c<U+200B>d' })).toBeVisible();
  await expect(strip(page).getByRole('link', { name: 'c<U+200B>d', exact: true })).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Back to e<U+202E>f' })).toBeVisible();
});

test('a wide, a tall and a small picture are all there, in their own shape', async ({ page }) => {
  const shape = (w: number, h: number) => (route: Route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>`,
    });
  const Files = ['wide.svg', 'tall.svg', 'small.svg'].map((name) => file(linen, name));
  const { answers } = await serve(page, collection(Files));
  answers.set('wide.svg', shape(4000, 500));
  answers.set('tall.svg', shape(500, 4000));
  answers.set('small.svg', shape(48, 48));
  for (const [width, height] of [
    [1280, 800],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [n, w, h] of [
      [1, 4000, 500],
      [2, 500, 4000],
      [3, 48, 48],
    ]) {
      await page.goto(`/files/m/C1/${n}`);
      const img = stage(page).getByRole('img');
      await pictured(img, w);
      const [box, around] = [(await img.boundingBox())!, (await stage(page).boundingBox())!];
      expect(box.width / box.height).toBeCloseTo(w / h, 1);
      expect(box.width).toBeLessThanOrEqual(around.width + 0.5);
      expect(box.height).toBeLessThanOrEqual(around.height + 0.5);
      if (n === 3 && width === 1280) expect(box.width).toBe(48);
      await fits(page);
    }
  }
});

for (const [name, w, h] of [
  ['long', 500, 8000],
  ['tall', 1280, 5000],
] as const) {
  test(`two taps on a ${name} picture, ${w}×${h}, fill the width, at the height tapped`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { api, answers } = await serve(page, collection([file(linen, 'tall.svg'), linen]));
    answers.set('tall.svg', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>`,
      }),
    );
    await page.goto('/files/m/C1/1');
    await attached(api);
    await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
    const img = stage(page).getByRole('img');
    await pictured(img, w);
    // As high as the stage, once the notice of connecting has given its place back.
    const { height } = (await stage(page).boundingBox())!;
    await expect.poll(async () => (await img.boundingBox())!.height).toBeCloseTo(height, 0);
    const before = (await img.boundingBox())!;
    expect(before.width).toBeLessThan(195);
    // A quarter of the way down, and beside the middle.
    const part = async (y: number) => {
      const box = (await img.boundingBox())!;
      return (y - box.y) / box.height;
    };
    const place: Step = [before.width / 4, -before.height / 4];
    const y = before.y + before.height / 4;
    await tapTwice(page, img, place);
    await expect.poll(async () => (await img.boundingBox())!.width).toBeCloseTo(390, 0);
    await still(page);
    expect((await img.boundingBox())!.x).toBeCloseTo(0, 0);
    expect(await part(y)).toBeCloseTo(0.25, 2);
    await tapTwice(page, stage(page));
    await expect.poll(async () => (await img.boundingBox())!.width).toBeCloseTo(before.width, 0);
  });
}

const header = (page: Page) => page.locator('header');
const band = (page: Page) =>
  page.locator('[data-shell-band]').evaluate((e) => e.getBoundingClientRect().height);

for (const [w, h] of [
  [667, 375],
  [844, 390],
  [932, 430],
]) {
  test.describe(`installed, on a phone on its side, ${w}×${h}`, () => {
    test.beforeEach(({ page }) => installed(page));

    test('the file has all but the viewer’s bar, until the phone is turned', async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const { api } = await serve(page);
      await page.goto('/files/m/C1/2');
      await attached(api);
      const img = stage(page).getByRole('img');
      await pictured(img);
      await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
      await expect(header(page)).toBeHidden();
      expect(await band(page)).toBe(0);
      await expect(main(page).getByText('2 of 6', { exact: true })).toBeVisible();
      await expect(strip(page)).toHaveCount(0);
      await expect(next(page)).toHaveCount(0);
      for (const [name, n] of [
        ['Next file', 3],
        ['Previous file', 2],
      ] as const) {
        const move = button(page, name);
        const { y, width, height } = (await move.boundingBox())!;
        expect([width, height]).toEqual([44, 44]);
        expect(y).toBeLessThan(10);
        // By key, as Safari on a Mac gives a button that is clicked no focus.
        await move.focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(at(n));
        await expect(move).toBeFocused();
      }
      await pictured(img);
      const back = main(page).getByRole('link', { name: 'Back to Homepage hero options' });
      expect((await back.boundingBox())!.y).toBeLessThan(10);
      expect((await back.boundingBox())!.height).toBe(44);
      await expect.poll(async () => (await stage(page).boundingBox())!.height).toBe(h - 53);
      // The picture is 640 by 360, and isn't made larger than it is.
      await expect
        .poll(async () => (await img.boundingBox())!.height)
        .toBeCloseTo(Math.min(360, h - 53), 0);
      await fits(page);

      // A video's controls are above the home indicator.
      for (const n of [3, 4, 5]) {
        await page.keyboard.press('ArrowRight');
        await expect(page).toHaveURL(at(n));
      }
      await expect
        .poll(async () => {
          const { y, height } = (await stage(page).locator('video').boundingBox())!;
          return y + height;
        })
        .toBeLessThanOrEqual(h - 34 + 0.5);

      await page.setViewportSize({ width: h, height: w });
      await expect(header(page)).toBeVisible();
      expect(await band(page)).toBe(92);
      expect((await header(page).boundingBox())!.y).toBe(92);
      await expect(strip(page)).toBeVisible();
      await expect(page).toHaveURL(at(5));
      await back.click();
      await expect(page).toHaveURL(onCollection);
    });

    test('turning it loses no focus', async ({ page }) => {
      const upright = { width: h, height: w };
      const side = { width: w, height: h };
      await serve(page);
      await page.setViewportSize(upright);
      await page.goto('/files/m/C1/2');
      await pictured(stage(page).getByRole('img'));
      for (const gone of [header(page).getByRole('link'), thumbs(page).nth(1)]) {
        await page.setViewportSize(upright);
        await gone.focus();
        await expect(gone).toBeFocused();
        await page.setViewportSize(side);
        await expect(stage(page)).toBeFocused();
        await page.setViewportSize(upright);
        await expect(header(page)).toBeVisible();
        await expect(stage(page)).toBeFocused();
      }
      await page.setViewportSize(side);
      await button(page, 'Next file').focus();
      await page.setViewportSize(upright);
      await expect(stage(page)).toBeFocused();
      // What is there both ways keeps it.
      const back = main(page).getByRole('link', { name: 'Back to Homepage hero options' });
      await back.focus();
      for (const size of [side, upright]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(200);
        await expect(back).toBeFocused();
      }
    });

    test('that the app is disconnected is plain, and said', async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const { api } = await serve(page);
      await page.goto('/files/m/C1/2');
      await attached(api);
      await pictured(stage(page).getByRole('img'));
      api.on('GET /api/v1/session', () => ({ status: 502 }));
      api.on('GET /api/v1/state', () => ({ status: 502 }));
      await api.drop();
      const notice = main(page).getByRole('status').locator('[data-connection-notice]');
      await expect(notice).toBeInViewport({ ratio: 1 });
      await expect(notice).toContainText('leto');
      await expect(stage(page).getByRole('img')).toBeInViewport();
      await expect(header(page)).toBeHidden();
    });

    test('the other pages keep the header', async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await serve(page);
      for (const path of ['/files/m/C1', '/files', '/']) {
        await page.goto(path);
        await expect(heading(page)).toBeVisible();
        await expect(header(page)).toBeVisible();
        expect(await band(page)).toBe(92);
      }
    });
  });
}

test('on its side the file and the bar are clear of the notch', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright sets the safe areas in Chromium alone');
  await installed(page);
  await page.setViewportSize({ width: 844, height: 390 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { top: 10, left: 59, right: 59, bottom: 21 },
  });
  await serve(page);
  await page.goto('/files/m/C1/2');
  await pictured(stage(page).getByRole('img'));
  await expect.poll(() => band(page)).toBe(10);
  const back = main(page).getByRole('link', { name: 'Back to Homepage hero options' });
  expect((await back.boundingBox())!.x).toBeGreaterThanOrEqual(59);
  expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(10);
  const around = (await stage(page).boundingBox())!;
  expect([around.x, around.width]).toEqual([59, 844 - 118]);
  const open = (await main(page).getByRole('link', { name: 'Open in browser' }).boundingBox())!;
  expect(open.x + open.width).toBeLessThanOrEqual(844 - 59);
});

test('in a low window a mouse moves on by the bar, with a long caption beside it', async ({
  page,
}) => {
  const Caption = 'A caption that is far too long for the bar of a phone that lies on its side';
  const Files = [file(linen, 'a.jpg', Caption), stack, { ...split, Caption }];
  await sharing(page);
  await serve(page, collection(Files));
  for (const [width, height] of [
    [667, 375],
    [1280, 480],
    [320, 450],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/files/m/C1/1');
    await pictured(stage(page).getByRole('img'));
    await expect(button(page, 'Previous file')).toBeDisabled();
    await button(page, 'Next file').click();
    await expect(page).toHaveURL(at(2));
    await button(page, 'Next file').click();
    await expect(page).toHaveURL(at(3));
    await expect(button(page, 'Next file')).toBeDisabled();
    expect((await heading(page).boundingBox())!.width).toBeGreaterThan(width / 5);
    for (const control of await main(page).locator('button, a').all()) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await fits(page);
  }
});

/** What comes from the core while a file is looked at, and has nothing to do with it. */
async function news(api: FakeApi) {
  const reads = () => api.requests.filter((r) => r.path.endsWith('/state')).length;
  const approval = requests.pass('r1');
  for (const what of [{ kind: 'config' }, { kind: 'approval', approval }] as const) {
    if (what.kind === 'approval') api.state.approvals = [approval];
    const before = reads();
    await api.send(envelope((api.state.seq ?? 0) + 1, what));
    await expect.poll(reads).toBeGreaterThan(before);
  }
}

for (const [where, path, tag] of [
  ['a video', '/files/m/C1/5', 'video'],
  ['a sound', '/files/m/C1/6', 'audio'],
  ['a sound in the collection', '/files/m/C1', 'audio'],
] as const) {
  test(`${where} plays on as other news comes from the core`, async ({ page }) => {
    const { api, asked } = await serve(page);
    await page.goto(path);
    await attached(api);
    const media = main(page).locator(path.endsWith('C1') ? tag : `.stage ${tag}`);
    await expect
      .poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState))
      .toBeGreaterThan(0);
    await quiet(asked);
    const element = await media.elementHandle();
    await element!.evaluate(async (m) => {
      const node = m as HTMLMediaElement;
      node.loop = true;
      await node.play();
    });
    await page.waitForTimeout(600);
    const before = asked.length;
    await news(api);
    await page.waitForTimeout(300);
    expect(await element!.evaluate((m) => [m.isConnected, (m as HTMLMediaElement).paused])).toEqual(
      [true, false],
    );
    // A browser may ask for more of the same file as it goes round.
    expect(asked.slice(before).filter((r) => r.method === 'HEAD')).toEqual([]);
    expect(asked.slice(before).some((r) => r.query.includes('attempt'))).toBe(false);
    if (page.context().browser()!.browserType().name() === 'chromium')
      expect(asked).toHaveLength(before);
  });
}

test('the strip stays where it is scrolled to as other news comes, and goes to the next file', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { api } = await serve(page, collection(copies(linen, 40)));
  await page.goto('/files/m/C1/3');
  await attached(api);
  await expect(thumbs(page)).toHaveCount(40);
  const scrolled = () => strip(page).evaluate((nav) => nav.scrollLeft);
  await strip(page).evaluate((nav) => nav.scrollTo(900, 0));
  await news(api);
  await page.waitForTimeout(300);
  expect(await scrolled()).toBe(900);
  await page.keyboard.press('ArrowRight');
  await expect(thumbs(page).nth(3)).toBeInViewport({ ratio: 1 });
});

test('news doesn’t put off the strip, which waits 20 seconds for the file in view', async ({
  page,
}) => {
  const { api, answers, asked } = await serve(page);
  hold(answers, stack.Name);
  await page.clock.install({ time: new Date('2026-12-31T12:00:00') });
  await page.clock.pauseAt(new Date('2026-12-31T12:00:01'));
  await page.goto('/files/m/C1/2');
  await attached(api);
  await expect.poll(() => asked.length).toBe(1);
  await page.clock.runFor(12_000);
  const states = () => api.requests.filter((r) => r.path.endsWith('/state')).length;
  const before = states();
  await api.send(envelope(2, { kind: 'config' }));
  await page.clock.runFor(1000);
  await expect.poll(states).toBeGreaterThan(before);
  await page.waitForTimeout(200);
  await page.clock.runFor(8000);
  await pictured(thumbs(page).nth(0).locator('img'));
});

test('a strip of videos has only those in view and a few beside them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { asked } = await serve(page, collection(copies(demo, 60)));
  await page.goto('/files/m/C1/20');
  const videos = strip(page).locator('video');
  await expect.poll(() => videos.count()).toBeGreaterThan(6);
  await quiet(asked);
  expect(await videos.count()).toBeLessThanOrEqual(13);
  for (const left of [1100, 1500, 1900]) {
    await strip(page).evaluate((nav, left) => nav.scrollTo(left, 0), left);
    await quiet(asked);
    expect(await videos.count()).toBeGreaterThan(6);
    expect(await videos.count()).toBeLessThanOrEqual(13);
  }
});

/**
 * The browser says that a video is at its place before it has asked for what is there, as WebKit
 * does on a slow machine: what breaks then had seemed to be loaded.
 */
async function settlesEarly(page: Page) {
  await page.addInitScript(() =>
    Object.defineProperty(HTMLMediaElement.prototype, 'seeking', { get: () => false }),
  );
}

for (const early of [false, true])
  test(`a video that breaks each time at a later place${early ? ', after it seemed to be there,' : ''} isn’t loaded again and again`, async ({
    page,
    browserName,
  }) => {
    if (early) await settlesEarly(page);
    const { asked, answers, askedFor } = await serve(page, collection([demo]));
    let broken = 0;
    answers.set(demo.Name, async (route) => {
      if (!/^bytes=[1-9]/.test(route.request().headers()['range'] ?? '')) return route.fallback();
      broken++;
      if (early) await new Promise((done) => setTimeout(done, 300));
      await route.abort();
    });
    await page.goto('/files/m/C1/1');
    await expect(stage(page).locator('video, [data-problem]')).toHaveCount(1);
    // WebKit asks for a later place on Linux, which CI runs, though not on a Mac.
    if (browserName === 'webkit' && process.platform === 'linux')
      await expect.poll(() => broken).toBeGreaterThan(0);
    const questions = () => askedFor(demo.Name, 'HEAD').map((q) => q.query);
    if (broken > 0) {
      await expect(stage(page)).toContainText('Nearhost couldn’t read this file');
      // The strip's still of it is a load of its own, with its own second try.
      await expect.poll(() => questions().length).toBe(4);
    }
    // That is the end of it.
    await quiet(asked);
    const before = asked.length;
    await page.waitForTimeout(3000);
    expect(asked.slice(before)).toEqual([]);
    for (const query of questions()) expect(questions().filter((q) => q === query)).toHaveLength(2);
  });

/** Its element loads well and then breaks, as over a poor link, whatever this browser asks for. */
async function breakOff(media: Locator, attempt: number) {
  if (attempt > 0) await expect(media).toHaveAttribute('src', new RegExp(`attempt=${attempt}`));
  await expect
    .poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState > 1 && !m.seeking))
    .toBe(true);
  await media.evaluate((m) => {
    m.dispatchEvent(new Event('seeked'));
    m.dispatchEvent(new Event('error'));
  });
}

for (const [kind, of] of Object.entries({ video: demo, audio: sound }))
  test(`${kind} that loaded and broke off twice can be tried again in the viewer`, async ({
    page,
  }) => {
    const { api } = await serve(page, collection([of]));
    await page.goto('/files/m/C1/1');
    await attached(api);
    const media = stage(page).locator(kind);
    await breakOff(media, 0);
    await breakOff(media, 1);
    await expect(stage(page)).toContainText('Nearhost couldn’t read this file');
    await expect(stage(page)).not.toContainText('Ask the agent');
    await stage(page).getByRole('button', { name: 'Try again' }).click();
    await expect(media).toHaveAttribute('src', /attempt=2/);
    await expect
      .poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState))
      .toBeGreaterThan(1);
    await expect(stage(page).locator('[data-problem]')).toHaveCount(0);
  });

for (const [kind, of] of Object.entries({ picture: linen, video: demo, sound }))
  test(`a ${kind} that never got going can be tried again in the viewer`, async ({ page }) => {
    await serve(page, collection([of]));
    let breaks = true;
    await page.route(/\/d\/C1\//, (route) =>
      breaks && route.request().method() === 'GET' ? route.abort() : route.fallback(),
    );
    await page.goto('/files/m/C1/1');
    await expect(stage(page)).toContainText('Ask the agent for');
    const again = stage(page).getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible();
    breaks = false;
    await again.click();
    await expect(stage(page).locator('[data-problem]')).toHaveCount(0);
    if (kind === 'picture') await pictured(stage(page).getByRole('img'));
    else
      await expect
        .poll(() =>
          stage(page)
            .locator('video, audio')
            .evaluate((m: HTMLMediaElement) => m.readyState),
        )
        .toBeGreaterThan(0);
  });

test('a video has its turn until the browser has gone to its place', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'seeking', {
      get: () => !(window as { arrived?: boolean }).arrived,
    });
  });
  const { asked } = await serve(page);
  await page.goto('/files/m/C1/5');
  const video = stage(page).locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  await page.waitForTimeout(300);
  // The strip waits for it.
  expect(new Set(asked.map((r) => r.path)).size).toBe(1);
  await video.evaluate((v) => {
    Object.assign(window, { arrived: true });
    v.dispatchEvent(new Event('seeked'));
  });
  await pictured(thumbs(page).nth(0).locator('img'));
});

test('a finger whose end never came doesn’t block the next swipe', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page);
  await page.goto('/files/m/C1/2');
  const img = stage(page).getByRole('img');
  await pictured(img);
  const lost = () =>
    img.evaluate((i) =>
      i.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 77,
          pointerType: 'touch',
          isPrimary: true,
          clientX: 200,
          clientY: 400,
          bubbles: true,
        }),
      ),
    );
  await lost();
  await touch(
    page,
    img,
    [
      [
        [70, 0],
        [-70, 0],
      ],
    ],
    5,
    false,
  );
  await expect(page).toHaveURL(at(3));
});

const keys = (page: Page, ...pressed: string[]) =>
  page.evaluate((pressed) => {
    for (const key of pressed)
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }, pressed);

for (const again of ['Escape', 'Back'] as const) {
  test(`a second ${again} while one is under way does nothing`, async ({ page }) => {
    await serve(page);
    await page.goto('/files');
    await page.locator('a[href="/files/m/C1"]').first().click();
    await grid(page)
      .getByRole('link', { name: /^Stacked/ })
      .click();
    await expect(page).toHaveURL(at(2));
    await expect(heading(page)).toHaveText('Stacked blankets');
    if (again === 'Escape') await keys(page, 'Escape', 'Escape', 'ArrowRight');
    else
      await main(page)
        .getByRole('link', { name: 'Back to Homepage hero options' })
        .evaluate((a) => {
          for (let i = 0; i < 2; i++) (a as HTMLElement).click();
        });
    await expect(page).toHaveURL(onCollection);
    await expect(grid(page).getByRole('link', { name: /^Stacked/ })).toBeFocused();
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(onCollection);
    await page.goBack();
    await expect(page).toHaveURL(/\/files$/);
  });
}

test('Escape works again when going back did nothing', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1');
  await grid(page)
    .getByRole('link', { name: /^Stacked/ })
    .click();
  await expect(heading(page)).toHaveText('Stacked blankets');
  await page.evaluate(() => {
    const back = history.back.bind(history);
    history.back = () => void (history.back = back);
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1200);
  await expect(page).toHaveURL(at(2));
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(onCollection);
});

test('after a reload Escape still goes back, and leaves the collection once', async ({ page }) => {
  await serve(page);
  await page.goto('/files');
  await page.locator('a[href="/files/m/C1"]').first().click();
  await grid(page)
    .getByRole('link', { name: /^Stacked/ })
    .click();
  await expect(heading(page)).toHaveText('Stacked blankets');
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(at(3));
  await expect(heading(page)).toHaveText('Split with a cushion');
  await page.reload();
  await expect(heading(page)).toHaveText('Split with a cushion');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(onCollection);
  await expect(grid(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/files$/);
});

test('why a file wasn’t shared isn’t said again on coming back to it', async ({ page }) => {
  await sharing(page);
  const { api } = await serve(page);
  await page.goto('/files/m/C1/2');
  await pictured(stage(page).getByRole('img'));
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 404;
  await button(page, 'Share').click();
  const why = main(page).locator('.unshared');
  await expect(why).toHaveText('This file isn’t there any more');
  await page.keyboard.press('ArrowRight');
  await expect(heading(page)).toHaveText('Split with a cushion');
  await page.keyboard.press('ArrowLeft');
  await expect(heading(page)).toHaveText('Stacked blankets');
  await expect(why).toBeEmpty();
});

test('a file too large to share is given up as it comes, when its size isn’t told', async ({
  page,
}) => {
  const shared = await sharing(page);
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes('hero-stack.jpg')) return real(input, init);
      const part = new Uint8Array(10_000_000);
      let parts = 0;
      const body = new ReadableStream({
        pull(stream) {
          Object.assign(window, { parts: ++parts });
          stream.enqueue(part);
          if (parts === 60) stream.close();
        },
      });
      return new Response(body);
    };
  });
  await serve(page);
  await page.goto('/files/m/C1/2');
  await pictured(stage(page).getByRole('img'));
  await button(page, 'Share').click();
  await expect(main(page).locator('.unshared')).toHaveText(
    'This file is too large to share from here. Open it in the browser instead.',
  );
  expect(await page.evaluate(() => (window as unknown as { parts: number }).parts)).toBeLessThan(
    25,
  );
  expect(await shared()).toEqual([]);
});

test('the file’s name is the picture’s alone, not the stage’s too', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1/2');
  await expect(stage(page)).toHaveAccessibleName('File in view');
  await expect(stage(page).getByRole('img', { name: 'Stacked blankets' })).toBeVisible();
});

test('plus and minus zoom the picture about its middle, and 0 fits it again', async ({ page }) => {
  await serve(page);
  await page.goto('/files/m/C1/2');
  const img = stage(page).getByRole('img');
  await pictured(img);
  const centre = async () => {
    const { x, y, width, height } = (await img.boundingBox())!;
    return [Math.round(x + width / 2), Math.round(y + height / 2)];
  };
  await still(page);
  const before = await centre();
  await page.keyboard.press('+');
  await expect.poll(() => zoom(page)).toBeCloseTo(1.5, 2);
  await page.keyboard.press('=');
  await expect.poll(() => zoom(page)).toBeCloseTo(2.25, 2);
  await still(page);
  expect(await centre()).toEqual(before);
  await page.keyboard.press('-');
  await expect.poll(() => zoom(page)).toBeCloseTo(1.5, 2);
  for (let i = 0; i < 8; i++) await page.keyboard.press('+');
  await expect.poll(() => zoom(page)).toBeCloseTo(5, 2);
  await page.keyboard.press('0');
  await expect.poll(() => zoom(page)).toBe(1);
  await page.keyboard.press('-');
  await page.waitForTimeout(100);
  expect(await zoom(page)).toBe(1);
  await expect(page).toHaveURL(at(2));
  // The browser's own zoom is its own.
  await page.evaluate(() =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: '+', ctrlKey: true, bubbles: true }),
    ),
  );
  await page.waitForTimeout(100);
  expect(await zoom(page)).toBe(1);
});
