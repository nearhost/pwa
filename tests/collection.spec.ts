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
  await open(page, collection([sound]));
  await page.goto('/files/m/C1');
  const seek = list(page).getByRole('slider', { name: 'Position in Order placed sound' });
  await expect(seek).toBeEnabled();
  await seek.focus();
  await page.keyboard.press('End');
  await expect(list(page).getByText('0:03 / 0:03')).toBeVisible();
  await expect(seek).toHaveAttribute('aria-valuetext', '0:03 of 0:03');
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

test('a slow file holds back those after it for a while, then keeps the place it was given', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const Files = [linen, demo, stack].map((f, i) => file(f, `${i}-${f.Name}`));
  const { answers, askedFor } = await open(page, collection(Files));
  const go = hold(answers, Files[1].Name);
  await page.goto('/files/m/C1');
  await expect(tiles(page)).toHaveCount(1);
  await expect.poll(() => askedFor(Files[2].Name).length).toBe(1);
  await page.waitForTimeout(400);
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page)).toHaveCount(3, { timeout: 3000 });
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
    await expect(tile(page, name).getByRole('button')).toHaveCount(0);
    await expect(tile(page, name).getByRole('link')).toHaveCount(0);
  }
  await expect(tiles(page).locator('bdi').first()).toHaveText(linen.Caption);

  const unread = tile(page, split.Name);
  await expect(place(unread).getByText('Nearhost couldn’t read this file')).toBeVisible();
  const again = unread.getByRole('button', { name: 'Try again' });
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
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
