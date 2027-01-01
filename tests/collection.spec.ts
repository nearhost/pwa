import { expect, test, type Page } from './test.js';
import { readFileSync } from 'node:fs';
import type { Locator, Route } from '@playwright/test';
import { envelope, fakeApi, type FakeApi, type FakeApiOptions } from './fake-api.js';
import { heroes } from './fixtures.js';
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
const box = (status: string) => ({ 'build-box': { status } }) as unknown as State['servers'];

const main = (page: Page) => page.locator('main');
const list = (page: Page) => main(page).getByRole('list', { name: 'Files' });
const tiles = (page: Page) => list(page).getByRole('listitem');
const tile = (page: Page, name: string) => tiles(page).filter({ hasText: name });
/** The place a tile's picture, player or problem has. */
const place = (t: Locator) => t.locator('[data-place]');
const boxes = (page: Page) =>
  tiles(page)
    .locator('[data-place]')
    .evaluateAll((all) =>
      all.map((e) => {
        const { x, y, width, height } = e.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );

interface Asked {
  method: string;
  path: string;
  v: string | null;
}

/**
 * Opens the page of a set. What it asks for is in asked, HEADs too. A test may answer a file its
 * own way, by name, or hold its answer until it lets go.
 */
async function open(page: Page, set: Collection = heroes, opts: FakeApiOptions = {}) {
  const api = await fakeApi(page, { ...opts, state: { media: [set], ...opts.state } });
  const asked: Asked[] = [];
  const answers = new Map<string, (route: Route) => Promise<void>>();
  const now = { asking: 0, most: 0 };
  // Asked first, as it was added last; what it falls back to is the fake core.
  await page.route(/\/d\/C1\//, async (route) => {
    const url = new URL(route.request().url());
    asked.push({
      method: route.request().method(),
      path: url.pathname,
      v: url.searchParams.get('v'),
    });
    now.most = Math.max(now.most, ++now.asking);
    try {
      const answer = answers.get(decodeURIComponent(url.pathname.split('/').at(-1)!));
      await (answer ? answer(route) : route.fallback());
    } finally {
      now.asking--;
    }
  });
  const askedFor = (name: string, method = 'GET') =>
    asked.filter((r) => r.method === method && r.path.endsWith(`/${encodeURIComponent(name)}`));
  const different = () => new Set(asked.map((r) => r.path)).size;
  return { api, asked, askedFor, different, answers, now };
}

/** Holds a file's answer; the function it gives lets it go. */
function hold(answers: Map<string, (route: Route) => Promise<void>>, name: string): () => void {
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  answers.set(name, async (route) => {
    await held;
    await route.fallback().catch(() => {});
  });
  return go;
}

const picture = (width: number, height: number) => (route: Route) =>
  route.fulfill({
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="teal"/></svg>`,
  });

async function attached(api: FakeApi) {
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
}

/** From here time passes only as the test says, with page.clock.runFor. */
async function stopClock(page: Page) {
  await page.clock.install({ time: new Date('2026-12-31T12:00:00') });
  await page.clock.pauseAt(new Date('2026-12-31T12:00:01'));
}

/** Passes time with the clock stopped, while the core goes on saying that it is there. */
async function pass(page: Page, api: FakeApi, seconds: number) {
  for (let left = seconds; left > 0; left -= 10) {
    await page.clock.runFor(Math.min(left, 10) * 1000);
    await api.heartbeat();
    // For what was asked for to get here.
    await page.waitForTimeout(20);
  }
}

/** Hides the page, as another tab in front does, or shows it again. */
async function see(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/** The set comes again: its files have new addresses. */
async function showAgain(api: FakeApi, set: Collection, seq = 2) {
  const Opened = `2026-11-27T14:${20 + seq}:00Z`;
  api.state.media = [{ ...set, Opened }];
  await api.send(envelope(seq, { kind: 'config' }));
  return Opened;
}

async function pictures(page: Page, n: number) {
  await expect
    .poll(() =>
      tiles(page)
        .locator('img')
        .evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length),
    )
    .toBe(n);
}

async function fits(page: Page) {
  expect(
    await page.evaluate(() => {
      const wide = [document.documentElement, document.querySelector('main ul')!];
      return Math.max(...wide.map((e) => e.scrollWidth - e.clientWidth));
    }),
  ).toBeLessThanOrEqual(0);
}

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('the set is on one page, in the agent’s order', async ({ page }) => {
        const Opened = new Date();
        Opened.setHours(14, 20, 0, 0);
        await open(page, { ...heroes, Opened: Opened.toISOString() });
        await page.goto('/files/m/C1');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Homepage hero options');
        const phone = size.name === 'phone portrait';
        // As in the canvas, the phone's bar has no room for the time.
        await expect(main(page).locator('.sub')).toHaveText(
          phone ? /^Claude Code on leto · 6 files/ : 'Claude Code on leto · 6 files · 14:20',
        );
        await expect(main(page).locator('.sub time')).toBeVisible({ visible: !phone });

        await expect(tiles(page)).toHaveCount(6);
        for (const [i, f] of heroes.Files.entries()) {
          const [caption, name] = await tiles(page).nth(i).locator('bdi').all();
          await expect(caption).toHaveText(f.Caption);
          await expect(name).toHaveText(f.Name);
          expect((await caption.boundingBox())!.y).toBeLessThan((await name.boundingBox())!.y);
        }
        await pictures(page, 4);
        const at = await boxes(page);
        if (phone) {
          expect(new Set(at.map((b) => b.x)).size).toBe(1);
          expect(new Set(at.map((b) => b.width)).size).toBe(1);
          expect(at.map((b) => b.y)).toEqual(at.map((b) => b.y).sort((a, b) => a - b));
        } else {
          // One height, each in its own proportions, and as many in the first row as there's room for.
          for (const b of at) expect(b.height).toBeCloseTo(at[0].height, 1);
          expect(Math.abs(at[0].width / at[0].height - 16 / 9)).toBeLessThan(0.02);
          expect(at[4].width).toBeLessThan(at[4].height);
          const inRow = size.viewport.width >= 1024 ? 3 : 2;
          expect(at.filter((b) => b.y === at[0].y)).toHaveLength(inRow);
        }
        for (const [i, name] of [
          [1, 'Linen, full width, hero-linen.jpg'],
          [5, 'New checkout on a phone, checkout-demo.mp4, video, 0:03'],
        ] as const) {
          await expect(list(page).getByRole('link', { name, exact: true })).toHaveAttribute(
            'href',
            `/files/m/C1/${i}`,
          );
        }
        await fits(page);
      });
    });
  }
}

test('a file with no caption has its name alone', async ({ page }) => {
  await open(page, collection([file(linen, 'one.jpg')]));
  await page.goto('/files/m/C1');
  await expect(main(page).locator('.sub')).toContainText('1 file ·');
  await expect(tiles(page).locator('bdi')).toHaveText(['one.jpg']);
  await expect(list(page).getByRole('link', { name: 'one.jpg', exact: true })).toBeVisible();
});

test('a video is a still with its length and no controls, and doesn’t play', async ({ page }) => {
  await open(page, collection([demo]));
  await page.goto('/files/m/C1');
  const video = tiles(page).locator('video');
  await expect(tiles(page).getByText('0:03')).toBeVisible();
  await expect
    .poll(() =>
      video.evaluate((v: HTMLVideoElement) => v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth),
    )
    .toBe(180);
  expect(
    await video.evaluate((v: HTMLVideoElement) => [v.paused, v.playsInline, v.controls, v.preload]),
  ).toEqual([true, true, false, 'metadata']);
});

test('a sound plays in its tile, one at a time, and stops as the page is left', async ({
  page,
}) => {
  const Files = [file(sound, 'ding.mp3', 'Ding'), file(sound, 'dong.mp3', 'Dong')];
  await open(page, collection(Files));
  await page.goto('/files/m/C1');
  await expect(tile(page, 'Ding').getByText('0:00 / 0:03')).toBeVisible();
  const playing = () =>
    page.locator('audio').evaluateAll((all) => all.map((a) => !(a as HTMLAudioElement).paused));
  expect(await playing()).toEqual([false, false]);
  const button = (name: string) => list(page).getByRole('button', { name, exact: true });
  await button('Play Ding').click();
  await expect(button('Pause Ding')).toBeVisible();
  await expect.poll(playing).toEqual([true, false]);
  await expect(page).toHaveURL(/\/files\/m\/C1$/);

  await button('Play Dong').press('Enter');
  await expect(button('Pause Dong')).toBeVisible();
  await expect(button('Play Ding')).toBeVisible();
  await expect.poll(playing).toEqual([false, true]);

  await button('Pause Dong').click();
  await expect.poll(playing).toEqual([false, false]);
  await button('Play Dong').click();
  await expect.poll(playing).toEqual([false, true]);
  const dong = await page.locator('audio').nth(1).elementHandle();
  await main(page).getByRole('link', { name: 'Back to files' }).click();
  await expect(page).toHaveURL(/\/files$/);
  expect(
    await dong!.evaluate((a) => [
      (a as HTMLAudioElement).paused,
      (a as HTMLAudioElement).getAttribute('src'),
    ]),
  ).toEqual([true, null]);
});

test('a sound is moved through with the keyboard', async ({ page }) => {
  const { askedFor } = await open(page, collection([sound]));
  await page.goto('/files/m/C1');
  const seek = list(page).getByRole('slider', { name: 'Position in Order placed sound' });
  await expect(seek).toBeEnabled();
  await seek.focus();
  await page.keyboard.press('End');
  await expect(list(page).getByText('0:03 / 0:03')).toBeVisible();
  await expect(seek).toHaveAttribute('aria-valuetext', '0:03 of 0:03');
  // Just before the end, which some browsers can't go to, and there it stays. Browsers don't agree
  // on how long it lasts, so this is how much is left.
  const audio = () =>
    page
      .locator('audio')
      .evaluate((a: HTMLAudioElement) => [
        (a.duration - a.currentTime).toFixed(1),
        a.paused,
        a.ended,
        !!a.error,
      ]);
  await page.waitForTimeout(300);
  expect(await audio()).toEqual(['0.1', true, false, false]);
  await expect(seek).toHaveAttribute('aria-valuetext', '0:03 of 0:03');
  expect(askedFor(sound.Name, 'HEAD')).toHaveLength(0);
  // Each press moves it, at the end too.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Number((await audio())[0])).toBeGreaterThan(0.1);
  await page.keyboard.press('End');
  await list(page).getByRole('button', { name: 'Play Order placed sound' }).click();
  await expect.poll(async () => (await audio())[2]).toBe(true);
  await expect(list(page).getByRole('button', { name: 'Play Order placed sound' })).toBeVisible();
  await expect(list(page).getByText('0:03 / 0:03')).toBeVisible();
  await seek.focus();
  await page.keyboard.press('Home');
  await expect(list(page).getByText('0:00 / 0:03')).toBeVisible();
});

test('of fifty videos on a phone, only those near the screen are asked for, four at once', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const Files = copies(demo, 50);
  const { asked, different, answers, now } = await open(page, collection(Files));
  // Answers take a while, as over SSH.
  for (const { Name } of Files) {
    answers.set(Name, async (route) => {
      await new Promise((done) => setTimeout(done, 120));
      await route.fallback().catch(() => {});
    });
  }
  await page.goto('/files/m/C1');
  await expect(tile(page, '1-checkout-demo.mp4').getByText('0:03')).toBeVisible();
  await page.waitForTimeout(2500);
  expect(different()).toBeGreaterThanOrEqual(2);
  expect(different()).toBeLessThanOrEqual(8);
  expect(asked.some((r) => r.path.includes('50-'))).toBe(false);
  await expect(tiles(page).first()).toHaveAttribute('aria-setsize', '50');

  // Each is reached by scrolling on.
  await expect
    .poll(
      async () => {
        await list(page).evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
        return tiles(page).count();
      },
      { timeout: 30_000, intervals: [200] },
    )
    .toBe(50);
  await expect(tile(page, '50-checkout-demo.mp4').getByText('0:03')).toBeVisible();
  expect(now.most).toBeLessThanOrEqual(4);
});

test('files that never answer give way to those that are scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const Files = copies(linen, 30);
  const { answers, askedFor } = await open(page, collection(Files));
  for (const { Name } of Files.slice(0, 6)) hold(answers, Name);
  await page.goto('/files/m/C1');
  // They have waited long enough to be shown, and four are being asked for.
  await expect.poll(() => tiles(page).count()).toBeGreaterThanOrEqual(6);
  // Being shown while it loads doesn't break off a file's request.
  for (const { Name } of Files.slice(0, 4)) expect(askedFor(Name)).toHaveLength(1);
  expect(askedFor(Files[4].Name)).toHaveLength(0);
  await expect
    .poll(
      async () => {
        await list(page).evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
        return askedFor('20-hero-linen.jpg').length;
      },
      { timeout: 15_000, intervals: [200] },
    )
    .toBe(1);
  await expect
    .poll(() =>
      tile(page, '20-hero-linen.jpg')
        .locator('img')
        .evaluate((i: HTMLImageElement) => i.naturalWidth),
    )
    .toBe(640);
});

test('a video that loaded before those ahead of it is kept as they take the room', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const Files = copies(demo, 6);
  const { answers } = await open(page, collection(Files));
  const go = Files.slice(0, 3).map(({ Name }) => hold(answers, Name));
  // None has waited so long that it is shown before its shape is known.
  await stopClock(page);
  await page.goto('/files/m/C1');
  const fourth = list(page).locator('video[src*="/4-checkout-demo.mp4"]');
  const loaded = (v: Locator) =>
    expect
      .poll(() => v.evaluate((v: HTMLVideoElement) => v.readyState >= v.HAVE_CURRENT_DATA))
      .toBe(true);
  await loaded(fourth);
  const video = await fourth.elementHandle();
  // The first two are tall, and fill what is near the screen.
  for (const i of [0, 1]) {
    go[i]();
    await expect(tile(page, Files[i].Name).getByText('0:03')).toBeVisible();
  }
  await page.waitForTimeout(150);
  await list(page).evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
  await page.clock.runFor(150);
  go[2]();
  await expect(tile(page, Files[3].Name).getByText('0:03')).toBeVisible();
  // The same element, so it isn't asked for again, and out of its turn.
  expect(await video!.evaluate((v) => v.isConnected)).toBe(true);
});

test('a slow file holds back those after it for a while, then keeps the place it was given', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const Files = [linen, demo, stack].map((f, i) => file(f, `${i}-${f.Name}`));
  const { answers, askedFor } = await open(page, collection(Files));
  const go = hold(answers, Files[1].Name);
  await stopClock(page);
  await page.goto('/files/m/C1');
  await expect(tiles(page)).toHaveCount(1);
  await expect.poll(() => askedFor(Files[2].Name).length).toBe(1);
  await page.clock.runFor(1400);
  await expect(tiles(page)).toHaveCount(1);
  await page.clock.runFor(200);
  await expect(tiles(page)).toHaveCount(3);
  await pictures(page, 2);
  const before = await boxes(page);
  expect(Math.abs(before[1].width / before[1].height - 16 / 9)).toBeLessThan(0.02);
  go();
  await expect(tile(page, Files[1].Name).getByText('0:03')).toBeVisible();
  // It is a tall video, and is all there in its box.
  await expect(tile(page, Files[1].Name).locator('video')).toHaveCSS('object-fit', 'contain');
  expect(await boxes(page)).toEqual(before);
  // Asked for once, though it was shown while it loaded.
  expect(askedFor(Files[2].Name)).toHaveLength(1);
});

for (const width of [1280, 390, 320]) {
  test(`a panorama and a long screenshot neither shrink to a sliver nor fill the page, ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    const { answers } = await open(
      page,
      collection([file(linen, 'wide.svg'), file(linen, 'tall.svg'), stack]),
    );
    answers.set('wide.svg', picture(8000, 500));
    answers.set('tall.svg', picture(500, 8000));
    await page.goto('/files/m/C1');
    await pictures(page, 3);
    const [wide, tall] = await boxes(page);
    expect(Math.abs(wide.width / wide.height - 3)).toBeLessThan(0.05);
    expect(tall.height).toBeLessThanOrEqual(700 * 0.75 + 1);
    expect(tall.width).toBeGreaterThanOrEqual(180);
    for (const name of ['wide.svg', 'tall.svg'])
      await expect(tile(page, name).locator('img')).toHaveCSS('object-fit', 'contain');
    await fits(page);
  });
}

test('a set that is shown again asks for every file again, and nothing moves', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { api, askedFor, answers } = await open(page, collection([linen, demo, stack, sound]));
  await page.goto('/files/m/C1');
  await attached(api);
  await pictures(page, 2);
  await expect(tile(page, demo.Name).getByText('0:03')).toBeVisible();
  await expect(list(page).getByText('0:00 / 0:03')).toBeVisible();
  const before = await boxes(page);
  await list(page).getByRole('button', { name: 'Play Order placed sound' }).click();

  // The first is another picture now, of another shape.
  answers.set(linen.Name, picture(300, 300));
  const Opened = '2026-11-27T14:25:00Z';
  api.state.media = [collection([linen, demo, stack, sound], { Opened })];
  await api.send(envelope(2, { kind: 'config' }));
  for (const f of [linen, demo, stack, sound])
    await expect.poll(() => askedFor(f.Name).map((r) => r.v)).toContain(Opened);
  await expect
    .poll(() =>
      tile(page, linen.Name)
        .locator('img')
        .evaluate((i: HTMLImageElement) => i.naturalWidth),
    )
    .toBe(300);
  expect(await boxes(page)).toEqual(before);
  // The old sound doesn't play on.
  await expect(list(page).getByRole('button', { name: 'Play Order placed sound' })).toBeVisible();
});

test('each problem takes its tile’s place, and the others still load', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const Files = [linen, stack, split, type, demo, sound].map((f) => ({ ...f }));
  const { api, askedFor, answers } = await open(page, collection(Files));
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 404;
  api.mediaStatus['/d/C1/3/hero-split.jpg'] = 500;
  const broken = (contentType: string) => (route: Route) =>
    route.fulfill({ contentType, body: 'not what it says it is' });
  answers.set(type.Name, broken('image/jpeg'));
  answers.set(demo.Name, broken('video/mp4'));
  answers.set(sound.Name, broken('audio/mpeg'));
  await page.goto('/files/m/C1');
  await pictures(page, 1);
  const says = [
    [stack.Name, 'This file isn’t there any more', 'It was moved or deleted on leto.'],
    [type.Name, 'This device can’t show this image', 'Ask the agent for a PNG instead.'],
    [demo.Name, 'This device can’t play this video', 'Ask the agent for an MP4 instead.'],
    [sound.Name, 'This device can’t play this sound', 'Ask the agent for an MP3 instead.'],
  ];
  for (const [name, title, hint] of says) {
    await expect(place(tile(page, name)).getByText(title)).toBeVisible();
    await expect(place(tile(page, name)).getByText(hint)).toBeVisible();
    // One that is there may have failed by its link, so it can be tried again.
    await expect(tile(page, name).getByRole('button', { name: 'Try again' })).toHaveCount(
      name === stack.Name ? 0 : 1,
    );
    await expect(tile(page, name).getByRole('link')).toHaveCount(0);
  }
  await expect(tiles(page).locator('bdi').first()).toHaveText(linen.Caption);

  const unread = tile(page, split.Name);
  await expect(place(unread).getByText('Nearhost couldn’t read this file')).toBeVisible();
  const again = unread.getByRole('button', { name: 'Try again' });
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Focus may land on a problem, which then says what it is; all are said once.
  await expect(tile(page, stack.Name).getByRole('group')).toHaveAccessibleName(
    'This file isn’t there any more',
  );
  await expect(main(page).getByRole('status')).toHaveText('5 files can’t be shown');
  // Whatever was tried again as the stream first opened is done.
  await attached(api);
  await page.waitForTimeout(300);
  const before = await boxes(page);
  const count = () => [askedFor(split.Name).length, askedFor(split.Name, 'HEAD').length];
  const [gets, heads] = count();
  expect(heads).toBe(gets);

  // It fails once more: asked for once, and its status once. The keyboard stays on it.
  await again.focus();
  await page.keyboard.press('Enter');
  await expect.poll(count).toEqual([gets + 1, heads + 1]);
  await expect(again).toBeFocused();
  await page.waitForTimeout(200);
  expect(count()).toEqual([gets + 1, heads + 1]);

  api.mediaStatus = {};
  await page.keyboard.press('Enter');
  await pictures(page, 2);
  await expect(unread.getByRole('link')).toBeFocused();
  expect(count()).toEqual([gets + 2, heads + 1]);
  expect(await boxes(page)).toEqual(before);
});

test('an error leads to one question about the file, and only for that file', async ({ page }) => {
  const { api, askedFor, asked } = await open(page, collection([linen, stack]));
  await page.goto('/files/m/C1');
  await attached(api);
  await pictures(page, 2);
  expect(asked.filter((r) => r.method === 'HEAD')).toEqual([]);
  api.mediaStatus['/d/C1/1/hero-linen.jpg'] = 404;
  api.state.media = [collection([linen, stack], { Opened: '2026-11-27T14:25:00Z' })];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(list(page).getByText('This file isn’t there any more')).toBeVisible();
  await pictures(page, 1);
  expect(askedFor(linen.Name, 'HEAD')).toHaveLength(1);
  expect(askedFor(linen.Name)).toHaveLength(2);
  expect(asked.filter((r) => r.method === 'HEAD')).toHaveLength(1);
});

test('a video that has only sound here can’t be played', async ({ page }) => {
  // As a browser does with a picture it can't decode beside a sound it can.
  const { answers } = await open(page, collection([demo]));
  const body = readFileSync(new URL('media/order-placed.mp3', import.meta.url));
  answers.set(demo.Name, (route) => route.fulfill({ contentType: 'audio/mpeg', body }));
  await page.goto('/files/m/C1');
  await expect(list(page).getByText('This device can’t play this video')).toBeVisible();
  // It was read, so another go would end the same.
  await expect(list(page).getByRole('button')).toHaveCount(0);
});

test('files on a server that isn’t connected say so, and load once it is back', async ({
  page,
}) => {
  const set = collection([linen, demo, sound], { Server: 'build-box' });
  const { api } = await open(page, set, { state: { servers: box('disconnected') } });
  for (const [i, f] of set.Files.entries()) api.mediaStatus[`/d/C1/${i + 1}/${f.Name}`] = 503;
  await page.goto('/files/m/C1');
  await expect(main(page).locator('.sub')).toContainText('Claude Code on build-box · 3 files');
  await attached(api);
  await expect(list(page).getByText('build-box isn’t connected')).toHaveCount(3);
  await expect(list(page).getByText('Connect it to see this file.')).toHaveCount(3);
  await expect(list(page).getByRole('button')).toHaveCount(0);
  api.mediaStatus = {};
  api.state.servers = box('connected');
  await api.send(envelope(2, { kind: 'config' }));
  await expect(list(page).getByText('build-box isn’t connected')).toHaveCount(0);
  await pictures(page, 1);
  await expect(tile(page, demo.Name).getByText('0:03')).toBeVisible();
  await expect(list(page).getByText('0:00 / 0:03')).toBeVisible();
});

test('while the core can’t be reached the page says so, and what failed is tried again after', async ({
  page,
}) => {
  const { api } = await open(page, collection([linen, stack]));
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 502;
  await page.goto('/files/m/C1');
  await attached(api);
  await expect(list(page).getByText('Nearhost couldn’t read this file')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
  api.on('GET /api/v1/session', () => ({ status: 502 }));
  api.on('GET /api/v1/state', () => ({ status: 502 }));
  await api.drop();
  await expect(page.locator('[data-connection-notice]')).toBeVisible();
  await expect(tiles(page)).toHaveCount(2);
  api.mediaStatus = {};
  api.on('GET /api/v1/state', () => ({ body: api.state }));
  await pictures(page, 2);
  await expect(page.locator('[data-connection-notice]')).toHaveCount(0);
});

test('long captions and names are there in full, at every width', async ({ page }) => {
  const Caption = 'A caption that goes on '.repeat(5).trim();
  const Name = `${'a-very-long-name-without-any-place-to-break-it'.repeat(4)}.jpg`;
  const Files = [linen, demo, sound].map((f, i) => ({
    ...f,
    Caption,
    Name: Name.replace('.jpg', `-${i}.${f.Name.split('.').at(-1)}`),
  }));
  await open(page, collection([...Files, stack]));
  for (const width of [1280, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/files/m/C1');
    await expect(tiles(page)).toHaveCount(4);
    const cut = await tiles(page)
      .locator('bdi')
      .evaluateAll((all) =>
        all.filter((e) => {
          const own = e.getBoundingClientRect();
          const li = e.closest('li')!.getBoundingClientRect();
          return own.right > li.right + 0.5 || own.bottom > li.bottom + 0.5;
        }),
      );
    expect(cut).toEqual([]);
    await fits(page);
  }
});

test('at 320 px each problem reads in its place', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { api } = await open(page, collection([linen, stack, sound, demo]));
  api.mediaStatus['/d/C1/1/hero-linen.jpg'] = 404;
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 500;
  api.mediaStatus['/d/C1/3/order-placed.mp3'] = 500;
  api.mediaStatus['/d/C1/4/checkout-demo.mp4'] = 404;
  await page.goto('/files/m/C1');
  await expect(list(page).getByText('Nearhost couldn’t read this file')).toHaveCount(2);
  await expect(list(page).getByText('This file isn’t there any more')).toHaveCount(2);
  await fits(page);
  const hidden = await list(page)
    .locator('[data-place] *')
    .evaluateAll((all) => all.filter((e) => e.scrollHeight > e.clientHeight + 1 && e.clientHeight));
  expect(hidden).toHaveLength(0);
});

test('what to ask for instead and Try again are both in a problem’s place, at every width', async ({
  page,
}) => {
  const { answers } = await open(page, collection([linen, sound, demo]));
  for (const { Name } of [linen, sound, demo])
    answers.set(Name, (route) => (isGet(route) ? route.abort() : route.fallback()));
  for (const width of [1280, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/files/m/C1');
    await expect(list(page).getByText('Ask the agent for')).toHaveCount(3);
    await expect(list(page).getByRole('button', { name: 'Try again' })).toHaveCount(3);
    await fits(page);
    const cut = await list(page)
      .locator('[data-problem] :is(p, button)')
      .evaluateAll((all) =>
        all
          .filter((e) => {
            const [own, at] = [e, e.closest('[data-place]')!].map((x) => x.getBoundingClientRect());
            return own.top < at.top || own.bottom > at.bottom || own.right > at.right;
          })
          .map((e) => e.textContent),
      );
    expect(cut, `${width} px`).toEqual([]);
  }
});

/** Every text by times larger, as a browser that enlarges text alone does it. */
async function enlarge(page: Page, times: number) {
  await page.evaluate((times) => {
    const visit = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule && rule.style.fontSize.endsWith('px'))
          rule.style.fontSize = `${parseFloat(rule.style.fontSize) * times}px`;
        if ('cssRules' in rule) visit(rule.cssRules as CSSRuleList);
      }
    };
    for (const sheet of document.styleSheets) visit(sheet.cssRules);
  }, times);
}

for (const times of [1, 1.3, 2])
  for (const width of [320, 390])
    test(`a problem is whole at ${width} px with text ${times} times the size`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const unread = file(sound, 'unread.mp3');
      const { api, answers } = await open(page, collection([sound, unread, linen, demo, stack]));
      for (const { Name } of [linen, sound, demo])
        answers.set(Name, (route) => (isGet(route) ? route.abort() : route.fallback()));
      api.mediaStatus['/d/C1/2/unread.mp3'] = 500;
      api.mediaStatus['/d/C1/5/hero-stack.jpg'] = 404;
      await page.goto('/files/m/C1');
      await attached(api);
      await expect(list(page).locator('[data-problem]')).toHaveCount(5);
      const before = (await boxes(page)).map((b) => b.height);
      await enlarge(page, times);
      expect(
        await page
          .locator('[data-problem] p')
          .first()
          .evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
      ).toBeCloseTo(14 * times);
      await expect(list(page).getByRole('button', { name: 'Try again' })).toHaveCount(4);
      await fits(page);
      const found = await list(page)
        .locator('[data-place]')
        .evaluateAll((all) => {
          const parts = all.flatMap((place) => {
            const at = place.getBoundingClientRect();
            return [...place.querySelectorAll('p, button')].map((e) => {
              const own = e.getBoundingClientRect();
              const em = parseFloat(getComputedStyle(e).fontSize);
              return {
                text: e.textContent,
                cut: own.top < at.top || own.bottom > at.bottom || own.right > at.right,
                // Words one to a line are as hard to read as cut ones.
                squeezed: e.matches('p') && own.height > 4.6 * em,
              };
            });
          });
          const scrolls = all
            .flatMap((place) => [...place.querySelectorAll('*')])
            .filter((e) => e.clientHeight && e.scrollHeight > e.clientHeight + 1).length;
          return { scrolls, wrong: parts.filter((p) => p.cut || p.squeezed) };
        });
      expect(found).toEqual({ scrolls: 0, wrong: [] });
      // It grows only for the words: a sound's place is as high as its player's otherwise.
      if (times === 1) expect(before[0]).toBe(96);
    });

test('what an agent wrote shows what it hides, in what is read out too', async ({ page }) => {
  const Files = [
    { ...linen, Name: 'a\u202eb.jpg', Caption: 'c\u200bd' },
    { ...sound, Name: 's.mp3', Caption: 'e\u200bf' },
  ];
  await open(page, collection(Files, { Requester: 'x\u200by' }));
  await page.goto('/files/m/C1');
  await expect(tiles(page).first().locator('bdi')).toHaveText(['c<U+200B>d', 'a<U+202E>b.jpg']);
  await expect(main(page).locator('.sub bdi').first()).toHaveText('x<U+200B>y');
  await expect(
    list(page).getByRole('link', { name: 'c<U+200B>d, a<U+202E>b.jpg', exact: true }),
  ).toBeVisible();
  await expect(
    list(page).getByRole('button', { name: 'Play e<U+200B>f', exact: true }),
  ).toBeVisible();
});

test('the keyboard goes through the tiles in order', async ({ page, browserName }) => {
  // Safari's Tab goes to links too only with Option, unless its settings say otherwise.
  const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await open(page, collection([linen, sound, demo]));
  await page.goto('/files/m/C1');
  await expect(tiles(page)).toHaveCount(3);
  await expect(list(page).getByRole('slider')).toBeEnabled();
  await main(page).getByRole('link', { name: 'Back to files' }).focus();
  const stops = [
    list(page),
    tiles(page).nth(0).getByRole('link'),
    tiles(page).nth(1).getByRole('button'),
    tiles(page).nth(1).getByRole('slider'),
    tiles(page).nth(2).getByRole('link'),
  ];
  for (const stop of stops) {
    await page.keyboard.press(next);
    await expect(stop).toBeFocused();
  }
});

test('a picture whose transfer broke once is shown, and one that can’t be decoded says so after a second', async ({
  page,
}) => {
  const { api, answers, asked } = await open(page, collection([linen, stack]));
  await page.goto('/files/m/C1');
  await attached(api);
  await pictures(page, 2);
  let broken = 0;
  answers.set(linen.Name, (route) =>
    route.request().method() === 'GET' && broken++ === 0 ? route.abort() : route.fallback(),
  );
  answers.set(stack.Name, (route) =>
    route.fulfill({ contentType: 'image/jpeg', body: 'not what it says it is' }),
  );
  const v = await showAgain(api, collection([linen, stack]));
  await expect(tile(page, stack.Name).getByText('This device can’t show this image')).toBeVisible();
  await pictures(page, 1);
  const methods = (name: string) =>
    asked.filter((r) => r.v === v && r.path.endsWith(name)).map((r) => r.method);
  expect(methods(linen.Name)).toEqual(['GET', 'HEAD', 'GET']);
  expect(methods(stack.Name)).toEqual(['GET', 'HEAD', 'GET', 'HEAD']);
});

test('a question still open as the app is back doesn’t decide about a file that loads', async ({
  page,
}) => {
  const { api, answers, askedFor } = await open(page, collection([linen]));
  await page.goto('/files/m/C1');
  await attached(api);
  await pictures(page, 1);
  let away = true;
  let answer = () => {};
  const asking = new Promise<void>((resolve) => (answer = resolve));
  answers.set(linen.Name, async (route) => {
    if (route.request().method() === 'HEAD') {
      await asking;
      return route.fallback().catch(() => {});
    }
    return away ? route.fulfill({ status: 502 }) : route.fallback();
  });
  await showAgain(api, collection([linen]));
  await expect.poll(() => askedFor(linen.Name, 'HEAD').length).toBe(1);
  away = false;
  await api.drop();
  await expect.poll(() => api.streams(), { timeout: 10_000 }).toBe(2);
  answer();
  await pictures(page, 1);
  await page.waitForTimeout(300);
  await expect(list(page).getByRole('group')).toHaveCount(0);
  await expect(tiles(page).locator('img')).toHaveCount(1);
});

test('a set shown again in another order keeps what the reader looks at in its place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const Files = copies(linen, 30);
  const { api, answers } = await open(page, collection(Files));
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => tiles(page).count()).toBeGreaterThan(5);
  await expect
    .poll(async () => {
      await list(page).evaluate((ul) => ul.scrollTo(0, 2000));
      return list(page).evaluate((ul) => ul.scrollTop);
    })
    .toBe(2000);
  await page.waitForTimeout(300);
  const inView = () =>
    tiles(page).evaluateAll((all) => {
      const top = all[0].parentElement!.getBoundingClientRect().top;
      const first = all.find((li) => li.getBoundingClientRect().bottom > top)!;
      return { name: first.textContent!.trim(), y: first.getBoundingClientRect().top };
    });
  const [count, before] = [await tiles(page).count(), await inView()];
  expect(count).toBeLessThan(30);
  // To the pixel, as a scroll is in whole ones.
  const stays = async () => {
    const now = await inView();
    expect(now.name).toBe(before.name);
    expect(Math.abs(now.y - before.y)).toBeLessThanOrEqual(1);
  };
  const go = hold(answers, Files[29].Name);
  await showAgain(api, collection([Files[29], ...Files.slice(0, 29)]));
  await expect(tiles(page).first()).toContainText('30-hero-linen.jpg');
  expect(await tiles(page).count()).toBeGreaterThan(count);
  await stays();
  await page.waitForTimeout(1000);
  go();
  await page.waitForTimeout(300);
  await stays();
});

test('turning the screen keeps the reader at the same file', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, collection(copies(linen, 30)));
  await page.goto('/files/m/C1');
  const ninth = tile(page, '9-hero-linen.jpg').first();
  // With enough after it, it can be scrolled to the top.
  await expect(async () => {
    await list(page).evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
    expect(await tiles(page).count()).toBeGreaterThan(14);
  }).toPass();
  await ninth.evaluate((li) => li.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(200);
  for (const [width, height] of [
    [844, 390],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await expect(ninth).toBeInViewport({ ratio: 0.3 });
  }
});

/** The names of the files asked for, each once, in order. */
const names = (asked: Asked[]) => [
  ...new Set(asked.map((r) => decodeURIComponent(r.path.split('/').at(-1)!))),
];

for (const [n, hung] of [
  [6, 4],
  [12, 8],
] as const) {
  test(`of ${n} pictures the first ${hung} never answer, and the rest load`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    const Files = copies(linen, n);
    const { api, asked, answers } = await open(page, collection(Files));
    for (const { Name } of Files.slice(0, hung)) hold(answers, Name);
    await stopClock(page);
    await page.goto('/files/m/C1');
    await attached(api);
    await expect.poll(() => names(asked).length).toBe(4);
    await pass(page, api, 19);
    await page.waitForTimeout(200);
    expect(names(asked)).toHaveLength(4);
    await pass(page, api, 1.5);
    if (hung === 8) {
      await expect.poll(() => names(asked).length).toBe(8);
      await pass(page, api, 38);
      await page.waitForTimeout(200);
      expect(names(asked)).toHaveLength(8);
      await pass(page, api, 2);
    }
    await pictures(page, n - hung);
    for (const { Name } of Files.slice(hung))
      expect(asked.filter((r) => r.path.endsWith(`/${Name}`))).toHaveLength(1);
  });
}

test('a picture that takes 25 seconds is shown, and was asked for once', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const Files = copies(linen, 6);
  const { api, answers, askedFor } = await open(page, collection(Files));
  const all = Files.slice(0, 4).map(({ Name }) => hold(answers, Name));
  await stopClock(page);
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => askedFor(Files[3].Name).length).toBe(1);
  await pass(page, api, 25);
  await pictures(page, 2);
  for (const go of all) go();
  await pictures(page, 6);
  for (const { Name } of Files) expect(askedFor(Name)).toHaveLength(1);
});

test('what loads as the connection is lost starts again once it is back', async ({ page }) => {
  const { api, answers, askedFor } = await open(page, collection([linen]));
  hold(answers, linen.Name);
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => askedFor(linen.Name).length).toBe(1);
  await page.waitForTimeout(200);
  // The stream's first opening is no reason to.
  expect(askedFor(linen.Name)).toHaveLength(1);
  answers.clear();
  await api.drop();
  await pictures(page, 1);
  expect(askedFor(linen.Name)).toHaveLength(2);
});

test('a sound that is gone or fails as it plays gives back its place', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const Files = [sound, ...copies(linen, 6)];
  const { api, answers, asked } = await open(page, collection(Files));
  await page.goto('/files/m/C1');
  await attached(api);
  await pictures(page, 6);
  const play = list(page).getByRole('button', { name: 'Play Order placed sound' });
  const loadsAtOnce = (v: string) =>
    names(asked.filter((r) => r.v === v && r.path.endsWith('.jpg'))).length;
  await play.click();
  await expect(list(page).getByRole('button', { name: /^Pause/ })).toBeVisible();
  for (const { Name } of Files.slice(1)) hold(answers, Name);
  let v = await showAgain(api, collection(Files));
  await expect.poll(() => loadsAtOnce(v)).toBe(4);

  // It is to play before it is there, and then can't be.
  let go = () => {};
  const broken = new Promise<void>((resolve) => (go = resolve));
  answers.set(sound.Name, async (route) => {
    await broken;
    await route.fulfill({ contentType: 'audio/mpeg', body: 'not a sound' }).catch(() => {});
  });
  v = await showAgain(api, collection(Files), 3);
  await play.click();
  await expect(list(page).getByRole('button', { name: /^Pause/ })).toBeVisible();
  await expect.poll(() => loadsAtOnce(v)).toBe(3);
  go();
  await expect(list(page).getByText('This device can’t play this sound')).toBeVisible();
  await expect.poll(() => loadsAtOnce(v)).toBe(4);
});

test('a sound paused before it is there takes no place once it is', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const pics = copies(linen, 6);
  const Files = [...pics.slice(0, 4), sound, ...pics.slice(4)];
  const { answers, askedFor } = await open(page, collection(Files));
  const all = pics.map(({ Name }) => hold(answers, Name));
  const go = hold(answers, sound.Name);
  await page.goto('/files/m/C1');
  const button = (name: RegExp) => list(page).getByRole('button', { name });
  await expect.poll(() => askedFor(pics[3].Name).length).toBe(1);
  await button(/^Play/).click();
  await expect.poll(() => askedFor(sound.Name).length).toBe(1);
  await button(/^Pause/).click();
  await expect(button(/^Play/)).toBeVisible();
  go();
  await expect(list(page).getByText('0:00 / 0:03')).toBeVisible();
  all[0]();
  await expect.poll(() => askedFor(pics[4].Name).length).toBe(1);
  all[1]();
  await expect.poll(() => askedFor(pics[5].Name).length).toBe(1);
});

test('a video that stops loading with nothing to show keeps its place in the queue', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const Files = copies(demo, 5);
  const { answers, asked } = await open(page, collection(Files));
  for (const { Name } of Files) hold(answers, Name);
  await page.goto('/files/m/C1');
  await expect.poll(() => names(asked).length).toBe(4);
  // The fifth has its place by now, and waits.
  await expect(tiles(page)).toHaveCount(5);
  await tiles(page)
    .locator('video')
    .evaluateAll((all) => all.forEach((v) => v.dispatchEvent(new Event('suspend'))));
  await page.waitForTimeout(300);
  expect(names(asked)).toHaveLength(4);
});

test('a video has its turn until the browser has gone to its still', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  // Safari asks for that place only after it has told that it has data.
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'seeking', {
      get: () => !(window as { arrived?: boolean }).arrived,
    });
  });
  const { asked } = await open(page, collection(copies(demo, 5)));
  await page.goto('/files/m/C1');
  const videos = tiles(page).locator('video');
  await expect
    .poll(() =>
      videos.evaluateAll(
        (all) => (all as HTMLVideoElement[]).filter((v) => v.readyState >= 2).length,
      ),
    )
    .toBe(4);
  // The fifth has its place by now, and waits.
  await expect(tiles(page)).toHaveCount(5);
  await page.waitForTimeout(300);
  expect(names(asked)).toHaveLength(4);
  await videos.evaluateAll((all) => {
    Object.assign(window, { arrived: true });
    for (const v of all) v.dispatchEvent(new Event('seeked'));
  });
  await expect.poll(() => names(asked).length).toBe(5);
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
  test(`a file that breaks each time at a later place${early ? ', after it seemed to be there,' : ''} isn’t loaded again and again`, async ({
    page,
    browserName,
  }) => {
    if (early) await settlesEarly(page);
    const Files = [demo, file(sound, 'ding.mp3', 'Ding')];
    const { api, answers, asked, askedFor } = await open(page, collection(Files));
    await page.goto('/files/m/C1');
    await attached(api);
    const seek = tile(page, 'Ding').getByRole('slider');
    await expect(seek).toBeEnabled();
    const broken: string[] = [];
    for (const { Name } of Files)
      answers.set(Name, async (route) => {
        if (!/^bytes=[1-9]/.test(route.request().headers()['range'] ?? '')) return route.fallback();
        broken.push(Name);
        if (early) await new Promise((done) => setTimeout(done, 300));
        await route.abort();
      });
    const v = await showAgain(api, collection(Files));
    await expect(tile(page, demo.Name).locator('video, [data-problem]')).toHaveCount(1);
    await expect(seek).toBeEnabled();
    await seek.press('End');
    // WebKit asks for a later place on Linux, which CI runs, though not on a Mac: a browser that has
    // the whole of a small file at once doesn't. Each then ends with its message.
    if (browserName === 'webkit' && process.platform === 'linux')
      await expect.poll(() => new Set(broken).size).toBe(Files.length);
    for (const name of new Set(broken))
      await expect(tile(page, name === demo.Name ? name : 'Ding')).toContainText(
        'Nearhost couldn’t read this file',
      );
    // That is the end of it.
    const before = asked.length;
    await page.waitForTimeout(3000);
    expect(asked.slice(before)).toEqual([]);
    for (const name of new Set(broken)) {
      const questions = askedFor(name, 'HEAD').filter((q) => q.v === v);
      expect(questions).toHaveLength(2);
    }
  });

const isGet = (route: Route) => route.request().method() === 'GET';

for (const [kind, of] of Object.entries({ picture: linen, video: demo, sound }))
  test(`a ${kind} that never got going has two more goes after Try again`, async ({ page }) => {
    const { api, answers, askedFor } = await open(page, collection([of]));
    let [broken, breaks] = [0, 2];
    answers.set(of.Name, (route) =>
      isGet(route) && broken < breaks ? (broken++, route.abort()) : route.fallback(),
    );
    // The stream opening loads afresh what failed before it.
    await page.goto('/files/m/C1');
    await attached(api);
    const again = list(page).getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible();
    await page.waitForTimeout(300);
    await expect(again).toBeVisible();
    await expect(list(page).getByText('Ask the agent for')).toBeVisible();
    // It breaks once more, and the go after that is made by itself.
    breaks = broken + 1;
    const heads = askedFor(of.Name, 'HEAD').length;
    await again.click();
    await expect(list(page).locator('[data-problem]')).toHaveCount(0);
    if (kind === 'picture') await pictures(page, 1);
    else await expect(list(page).getByText('0:03')).toBeVisible();
    expect(broken).toBe(breaks);
    expect(askedFor(of.Name, 'HEAD')).toHaveLength(heads + 1);
  });

for (const [kind, of] of Object.entries({ picture: linen, video: demo, sound }))
  for (const ends of ['works', 'fails'])
    test(`the keyboard stays with a ${kind} tried again whose second go ${ends}`, async ({
      page,
    }) => {
      const { api, answers } = await open(page, collection([of]));
      let [broken, breaks] = [0, Infinity];
      answers.set(of.Name, (route) =>
        isGet(route) && broken < breaks ? (broken++, route.abort()) : route.fallback(),
      );
      await page.goto('/files/m/C1');
      await attached(api);
      const it = tiles(page).first();
      const again = it.getByRole('button', { name: 'Try again' });
      await expect(again).toBeVisible();
      await page.waitForTimeout(300);
      const before = broken;
      if (ends === 'works') breaks = before + 1;
      await again.focus();
      await page.keyboard.press('Enter');
      if (ends === 'fails') {
        await expect.poll(() => broken).toBe(before + 2);
        await expect(again).toBeFocused();
        return;
      }
      await expect(it.locator('img, video, audio')).toHaveAttribute('src', /attempt=/);
      await expect.poll(() => broken).toBe(breaks);
      if (kind === 'picture') await pictures(page, 1);
      else await expect(it.getByText('0:03')).toBeVisible();
      await expect(
        kind === 'sound' ? it.getByRole('button', { name: /^Play/ }) : it.getByRole('link'),
      ).toBeFocused();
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

for (const [kind, { Name, Caption }] of Object.entries({
  video: demo,
  audio: file(sound, 'ding.mp3', 'Ding'),
}))
  test(`${kind} that loaded and broke off twice can be tried again`, async ({ page }) => {
    const { api } = await open(page, collection([demo, file(sound, 'ding.mp3', 'Ding')]));
    await page.goto('/files/m/C1');
    await attached(api);
    const it = tile(page, kind === 'audio' ? Caption! : Name);
    const media = it.locator(kind);
    await breakOff(media, 0);
    await breakOff(media, 1);
    await expect(it).toContainText('Nearhost couldn’t read this file');
    await expect(it).not.toContainText('Ask the agent');
    await it.getByRole('button', { name: 'Try again' }).click();
    await expect(media).toHaveAttribute('src', /attempt=2/);
    await expect
      .poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState))
      .toBeGreaterThan(1);
    await expect(it.locator('[data-problem]')).toHaveCount(0);
  });

test('a question about a file ends with the page, and with the file’s address', async ({
  page,
}) => {
  const { api, answers, askedFor } = await open(page, collection([linen]));
  await page.goto('/files/m/C1');
  await attached(api);
  await pictures(page, 1);
  let ended = 0;
  page.on('requestfailed', (r) => void (r.method() === 'HEAD' && ended++));
  answers.set(linen.Name, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ status: 500 });
    await new Promise(() => {});
  });
  await showAgain(api, collection([linen]));
  await expect.poll(() => askedFor(linen.Name, 'HEAD').length).toBe(1);
  await showAgain(api, collection([linen]), 3);
  await expect.poll(() => ended).toBe(1);
  await expect.poll(() => askedFor(linen.Name, 'HEAD').length).toBe(2);
  await main(page).getByRole('link', { name: 'Back to files' }).click();
  await expect.poll(() => ended).toBe(2);
});

test('a video far from the screen is let go, keeps its box, and loads again when it is near', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const Files = [demo, linen, ...copies(linen, 20)];
  const { askedFor } = await open(page, collection(Files));
  await page.goto('/files/m/C1');
  const first = tiles(page).first();
  await expect(first.getByText('0:03')).toBeVisible();
  await pictures(page, await tiles(page).locator('img').count());
  const height = (await place(first).boundingBox())!.height;
  await expect(async () => {
    await list(page).evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
    await expect(first.locator('video')).toHaveCount(0, { timeout: 100 });
  }).toPass();
  expect((await place(first).boundingBox())!.height).toBe(height);
  await expect(tiles(page).nth(1).locator('img')).toHaveCount(1);
  const before = askedFor(demo.Name).length;
  await list(page).evaluate((ul) => ul.scrollTo(0, 0));
  await expect(first.locator('video')).toHaveCount(1);
  await expect.poll(() => askedFor(demo.Name).length).toBeGreaterThan(before);
});

test('a video whose transfer broke before its details is shown, and an unsupported one says so after a second', async ({
  page,
}) => {
  const other = file(demo, 'other.mp4');
  const { api, answers, asked } = await open(page, collection([demo, other]));
  await page.goto('/files/m/C1');
  await attached(api);
  await expect(list(page).getByText('0:03')).toHaveCount(2);
  // WebKit may still be asking for the still of the one before, which isn't the one to break.
  const again = (route: Route) => route.request().url().includes(encodeURIComponent('T14:22:00Z'));
  let broken = 0;
  answers.set(demo.Name, (route) =>
    again(route) && route.request().method() === 'GET' && broken++ === 0
      ? route.abort()
      : route.fallback(),
  );
  answers.set(other.Name, (route) =>
    route.fulfill({ contentType: 'video/mp4', body: 'not what it says it is' }),
  );
  const v = await showAgain(api, collection([demo, other]));
  await expect(tile(page, other.Name).getByText('This device can’t play this video')).toBeVisible();
  await expect(tile(page, demo.Name).getByText('0:03')).toBeVisible();
  await expect(tile(page, demo.Name).locator('video')).toHaveCount(1);
  const questions = (name: string) =>
    asked.filter((r) => r.v === v && r.method === 'HEAD' && r.path.endsWith(`/${name}`)).length;
  expect(broken).toBeGreaterThan(0);
  expect(questions(demo.Name)).toBe(1);
  expect(questions(other.Name)).toBe(2);
});

test('a reader at the top stays there as a set comes again and as the screen turns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const Files = copies(linen, 12);
  const { api } = await open(page, collection(Files));
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => tiles(page).count()).toBeGreaterThan(4);
  await showAgain(api, collection([Files[11], ...Files.slice(0, 11)]));
  await expect(tiles(page).first()).toContainText('12-hero-linen.jpg');
  const top = () => list(page).evaluate((ul) => ul.scrollTop);
  await page.waitForTimeout(300);
  expect(await top()).toBe(0);
  for (const [width, height] of [
    [844, 390],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    expect(await top()).toBe(0);
  }
});

test('files that never answer are asked for less and less, and not while the page is hidden', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const Files = copies(linen, 14);
  const { api, asked, askedFor, answers } = await open(page, collection(Files));
  const hung = Files.slice(0, 12);
  for (const { Name } of hung) hold(answers, Name);
  await stopClock(page);
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => names(asked).length).toBe(4);
  await pass(page, api, 90);
  await pictures(page, 2);
  await pass(page, api, 210);
  const half = asked.length;
  await pass(page, api, 300);
  // Each runs for 1, 2, then 4 minutes before it gives up: a fifth request is after 15.
  for (const { Name } of hung) expect(askedFor(Name).length).toBeLessThanOrEqual(4);
  expect(asked.length - half).toBeLessThan(half);

  await see(page, 'hidden');
  await page.waitForTimeout(200);
  const before = asked.length;
  await pass(page, api, 1200);
  expect(asked).toHaveLength(before);
  await see(page, 'visible');
  await pass(page, api, 70);
  await expect.poll(() => asked.length).toBeGreaterThan(before);
});

test('that every file is shown after failures is said once', async ({ page }) => {
  const { api } = await open(page, collection([linen, stack, split]));
  api.mediaStatus['/d/C1/1/hero-linen.jpg'] = 500;
  api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 500;
  await page.goto('/files/m/C1');
  await attached(api);
  const status = main(page).getByRole('status');
  await expect(status).toHaveText('2 files can’t be shown');
  await status.evaluate((e) => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => said.push(e.textContent)).observe(e, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  api.mediaStatus = {};
  await tile(page, linen.Name).getByRole('button', { name: 'Try again' }).click();
  await expect(status).toHaveText('1 file can’t be shown');
  await tile(page, stack.Name).getByRole('button', { name: 'Try again' }).click();
  await expect(status).toHaveText('All files are shown');
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([
    '1 file can’t be shown',
    'All files are shown',
  ]);
});

/**
 * Opens two sounds, and has the first fail at 1.5 s. What is asked about it, and then its file, are
 * answered when the test lets them.
 */
async function failing(page: Page, playing: boolean, clockStopped = false) {
  const Files = [file(sound, 'ding.mp3', 'Ding'), file(sound, 'dong.mp3', 'Dong')];
  const { api, answers, askedFor } = await open(page, collection(Files));
  await page.goto('/files/m/C1');
  await attached(api);
  // The stream opens only as time passes, and would start the file again once it does.
  if (clockStopped) await pass(page, api, 1);
  const ding = tile(page, 'Ding');
  const audio = ding.locator('audio');
  const seek = ding.getByRole('slider');
  await expect(seek).toBeEnabled();
  await expect(tile(page, 'Dong').getByRole('slider')).toBeEnabled();
  if (playing) await ding.getByRole('button', { name: 'Play Ding' }).click();
  if (playing) await expect(ding.getByRole('button', { name: 'Pause Ding' })).toBeVisible();
  const go = { HEAD: () => {}, GET: () => {} };
  const held = {
    HEAD: new Promise<void>((resolve) => (go.HEAD = resolve)),
    GET: new Promise<void>((resolve) => (go.GET = resolve)),
  };
  answers.set('ding.mp3', async (route) => {
    await held[route.request().method() as 'HEAD' | 'GET'];
    await route.fallback().catch(() => {});
  });
  const set = (to: number) =>
    seek.evaluate((e: HTMLInputElement, to) => {
      e.value = String(to);
      e.dispatchEvent(new Event('input', { bubbles: true }));
    }, to);
  await set(1.5);
  await audio.evaluate((a) => a.dispatchEvent(new Event('error')));
  await expect.poll(() => askedFor('ding.mp3', 'HEAD').length).toBe(1);
  const reloading = () => expect(audio).toHaveAttribute('src', /attempt=1$/);
  const at = () => audio.evaluate((a: HTMLAudioElement) => a.currentTime);
  const paused = () => audio.evaluate((a: HTMLAudioElement) => a.paused);
  /** It is there, and waits where it was. */
  const waitsAt = async (place: number) => {
    await expect(seek).toBeEnabled();
    await expect.poll(at).toBeCloseTo(place, 1);
    await page.waitForTimeout(300);
    expect(await at()).toBeCloseTo(place, 1);
    expect(await paused()).toBe(true);
    await expect(ding.getByRole('button', { name: 'Play Ding' })).toBeVisible();
  };
  const audioSrc = () => audio.getAttribute('src');
  return { api, ding, seek, go, set, reloading, at, paused, waitsAt, audioSrc };
}

for (const playing of [false, true]) {
  test(`a sound that fails and is loaded again is where it was, ${playing ? 'playing' : 'paused'}`, async ({
    page,
    browserName,
  }) => {
    const { ding, seek, go, reloading, at, paused, waitsAt } = await failing(page, playing);
    go.HEAD();
    await reloading();
    go.GET();
    await expect(seek).toBeEnabled();
    await expect.poll(at).toBeGreaterThanOrEqual(1.5);
    if (!playing) await waitsAt(1.5);
    // Safari may refuse one that no press started.
    else if (browserName !== 'webkit') await expect.poll(at).toBeGreaterThan(1.7);
    if (!(await paused())) await ding.getByRole('button', { name: 'Pause Ding' }).click();
    await expect.poll(paused).toBe(true);

    // The slider and its line are where the sound is, and a key moves it on from there.
    const shown = () =>
      seek.evaluate((e: HTMLInputElement) => [
        Number(e.value),
        (parseFloat(e.style.getPropertyValue('--at')) / 100) * Number(e.max),
      ]);
    const was = await at();
    await expect
      .poll(async () => Math.max(...(await shown()).map((n) => Math.abs(n - was))))
      .toBeLessThan(0.11);
    await seek.press('ArrowLeft');
    await expect.poll(at).toBeLessThan(was);
    expect(was - (await at())).toBeLessThan(0.21);
  });
}

test('a sound that is loaded again doesn’t play over another started since', async ({ page }) => {
  const { go, reloading, waitsAt } = await failing(page, true);
  await tile(page, 'Dong').getByRole('button', { name: 'Play Dong' }).click();
  go.HEAD();
  await reloading();
  go.GET();
  await waitsAt(1.5);
  const dong = tile(page, 'Dong').locator('audio');
  expect(await dong.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
});

test('a sound paused or moved by hand while it is asked about stays so', async ({ page }) => {
  const { ding, go, set, reloading, waitsAt } = await failing(page, true);
  await ding.getByRole('button', { name: 'Pause Ding' }).click();
  await set(0.5);
  go.HEAD();
  await reloading();
  go.GET();
  await waitsAt(0.5);
});

test('a sound paused by hand while it is loaded again stays so', async ({ page, browserName }) => {
  const { ding, go, reloading, waitsAt } = await failing(page, true);
  go.HEAD();
  await reloading();
  const pause = ding.getByRole('button', { name: 'Pause Ding' });
  // Safari may refuse one that no press started, and then a press does.
  if (browserName === 'webkit' && !(await pause.isVisible()))
    await ding.getByRole('button', { name: 'Play Ding' }).click();
  await pause.click();
  go.GET();
  await waitsAt(1.5);
});

test('the button of a sound that plays on by itself pauses it from the start', async ({ page }) => {
  const { ding, go, reloading, paused } = await failing(page, true);
  // A busy browser tells late that it plays.
  await page.evaluate(() =>
    document.addEventListener('play', (e) => e.stopImmediatePropagation(), { capture: true }),
  );
  go.HEAD();
  await reloading();
  // Safari may refuse one that no press started.
  const name = (await paused()) ? 'Play Ding' : 'Pause Ding';
  await expect(ding.getByRole('button', { name })).toBeVisible({ timeout: 1000 });
});

test('two presses of Play in the same moment leave the sound paused', async ({ page }) => {
  await open(page);
  await page.goto('/files/m/C1');
  const ding = tile(page, sound.Name);
  const button = ding.getByRole('button');
  const audio = ding.locator('audio');
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.readyState)).toBeGreaterThan(0);
  const press = (times: number) =>
    button.evaluate((b: HTMLElement, times) => {
      for (let i = 0; i < times; i++) b.click();
    }, times);
  const paused = () => audio.evaluate((a: HTMLAudioElement) => a.paused);
  await press(2);
  await page.waitForTimeout(200);
  expect(await paused()).toBe(true);
  await expect(button).toHaveAccessibleName(/^Play/);
  await press(3);
  await page.waitForTimeout(200);
  expect(await paused()).toBe(false);
  await expect(button).toHaveAccessibleName(/^Pause/);
  await press(2);
  await page.waitForTimeout(200);
  expect(await paused()).toBe(false);
  await expect(button).toHaveAccessibleName(/^Pause/);
});

for (const slow of ['HEAD', 'GET'] as const) {
  test(`a sound that is there again only after 10 seconds waits where it was, ${slow}`, async ({
    page,
  }) => {
    await stopClock(page);
    const { api, go, reloading, waitsAt, audioSrc } = await failing(page, true, true);
    if (slow === 'GET') {
      go.HEAD();
      await reloading();
    }
    await pass(page, api, 11);
    if (slow === 'HEAD') expect(await audioSrc()).not.toContain('attempt');
    go.HEAD();
    await reloading();
    go.GET();
    await waitsAt(1.5);
  });
}

test('a few pictures whose requests died out of view are shown in the end', async ({ page }) => {
  const Files = copies(linen, 3);
  const { api, answers, asked } = await open(page, collection(Files));
  for (const { Name } of Files) hold(answers, Name);
  await stopClock(page);
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => asked.length).toBe(3);
  await see(page, 'hidden');
  await pass(page, api, 20);
  await see(page, 'visible');
  answers.clear();
  // The stream opens anew, in real time, before more of the clock's goes by.
  await expect
    .poll(async () => {
      await page.clock.runFor(100);
      return api.streams();
    })
    .toBe(2);
  await page.waitForTimeout(200);
  await pass(page, api, 60);
  expect(asked).toHaveLength(3);
  await pass(page, api, 60);
  await pictures(page, 3);
  expect(asked).toHaveLength(6);
});

test('a picture alone that takes 100 seconds is asked for once', async ({ page }) => {
  const { api, answers, asked } = await open(page, collection([linen]));
  const go = hold(answers, linen.Name);
  await stopClock(page);
  await page.goto('/files/m/C1');
  await attached(api);
  await pass(page, api, 100);
  go();
  await pictures(page, 1);
  expect(asked).toHaveLength(1);
});

test('what was lost with the connection starts again though its server is back later', async ({
  page,
}) => {
  const set = collection([linen], { Server: 'build-box' });
  const { api, answers, askedFor } = await open(page, set, {
    state: { servers: box('connected') },
  });
  hold(answers, linen.Name);
  await page.goto('/files/m/C1');
  await attached(api);
  await expect.poll(() => askedFor(linen.Name).length).toBe(1);
  api.state.servers = box('connecting');
  await api.drop();
  await expect.poll(() => api.streams(), { timeout: 10_000 }).toBe(2);
  await page.waitForTimeout(300);
  expect(askedFor(linen.Name)).toHaveLength(1);
  answers.clear();
  api.state.servers = box('connected');
  await api.send(envelope(2, { kind: 'config' }));
  await pictures(page, 1);
  expect(askedFor(linen.Name)).toHaveLength(2);
});

for (const [why, again] of [
  ['29 seconds out of view', false],
  ['31 seconds out of view', true],
  ['a lost connection', true],
  ['a lost connection while out of view for a moment', true],
] as const) {
  test(`after ${why} what loads ${again ? 'starts again' : 'goes on'}, and what failed is tried again`, async ({
    page,
  }) => {
    const { api, answers, askedFor } = await open(page, collection([linen, stack]));
    const go = hold(answers, linen.Name);
    api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 500;
    await stopClock(page);
    await page.goto('/files/m/C1');
    await attached(api);
    // It is shown once the one before it has had its time.
    await expect.poll(() => askedFor(stack.Name, 'HEAD').length).toBeGreaterThan(0);
    await pass(page, api, 2);
    await expect(list(page).getByText('Nearhost couldn’t read this file')).toBeVisible();
    expect(askedFor(linen.Name)).toHaveLength(1);
    const failed = askedFor(stack.Name).length;
    const streams = await api.streams();
    api.mediaStatus = {};
    const hidden = why.startsWith('29') ? 29 : why.startsWith('31') ? 31 : 3;
    if (why !== 'a lost connection') {
      await see(page, 'hidden');
      await pass(page, api, hidden - 1);
    }
    if (why.startsWith('a lost')) await api.drop();
    await page.clock.runFor(1000);
    if (why !== 'a lost connection') await see(page, 'visible');
    await expect
      .poll(async () => {
        await page.clock.runFor(100);
        return askedFor(stack.Name).length;
      })
      .toBe(failed + 1);
    expect(await api.streams()).toBeGreaterThan(streams);
    await page.waitForTimeout(300);
    expect(askedFor(linen.Name)).toHaveLength(again ? 2 : 1);
    go();
    await pictures(page, 2);
  });
}
