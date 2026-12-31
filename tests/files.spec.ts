import { expect, test, type Page } from './test.js';
import { envelope, fakeApi, type FakeApi } from './fake-api.js';
import { checkoutPlan, heroes, trees } from './fixtures.js';
import { schemes, sizes } from './sizes.js';
import type { State } from '../src/lib/api/types.js';

type Collection = NonNullable<State['media']>[number];

/** heroes as another collection: its own id, and what the test changes. */
const like = (ID: string, over: Partial<Collection> = {}): Collection => ({
  ...heroes,
  ID,
  ...over,
});
/** The files of heroes with these names, in this order. */
const files = (...names: string[]) =>
  names.map((name) => heroes.Files.find((f) => f.Name === name)!);

async function withFiles(page: Page, state: Partial<State> = {}): Promise<FakeApi> {
  const api = await fakeApi(page, { state: { media: [heroes], documents: trees, ...state } });
  api.documents['/d/T1/docs/plans/checkout.md'] = { markdown: checkoutPlan, title: 'checkout.md' };
  return api;
}

const main = (page: Page) => page.locator('main');
const row = (page: Page, name: string | RegExp) => main(page).getByRole('link', { name });
const section = (page: Page, name: string) => main(page).getByRole('region', { name });
const thumbs = (page: Page) => main(page).locator('[data-thumb]');

/** Until every picture in the thumbnails has loaded. */
async function loaded(page: Page) {
  const pictures = thumbs(page).locator('img');
  await expect
    .poll(() =>
      pictures.evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);
}

async function fits(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('the list shows a collection among the folders, and it opens its page', async ({
        page,
      }) => {
        const api = await withFiles(page);
        await page.goto('/files');
        await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Files');
        // Newest first, whatever its kind.
        await expect(main(page).getByRole('heading', { level: 2 })).toHaveText([
          'Homepage hero options',
          'api',
          'storefront',
        ]);
        await expect(section(page, 'Homepage hero options').locator('.who')).toHaveText(
          'leto · Claude Code',
        );
        const link = row(page, /^Homepage hero options, 6 files/);
        await expect(link.locator('time')).toHaveAttribute('datetime', heroes.Opened);
        await expect(link.locator('time')).not.toBeEmpty();
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        // Four pictures and the number of the rest, or three where there is no room for four.
        const many = size.name === 'phone portrait' ? 3 : 4;
        await expect(thumbs(page)).toHaveCount(many);
        await expect(link.getByText(`+${6 - many}`)).toBeVisible();
        await loaded(page);
        expect(api.documentRequests).toContain(
          `/d/C1/1/hero-linen.jpg?v=${encodeURIComponent(heroes.Opened)}`,
        );
        await fits(page);

        // A folder looks as it did.
        await expect(section(page, 'storefront').locator('.who')).toHaveText('leto · Claude Code');
        await expect(main(page).getByText('/Users/ecs/Code/storefront')).toBeVisible();
        await expect(row(page, /checkout\.md/)).toHaveAttribute(
          'href',
          '/files/d/T1/docs/plans/checkout.md',
        );

        // The sections' count: three documents and a collection.
        if (size.viewport.width >= 1024) {
          await expect(
            page.getByRole('navigation', { name: 'Nearhost' }).getByRole('link', { name: /Files/ }),
          ).toHaveText(/^\s*Files\s*4$/);
        }

        await link.click();
        await expect(page).toHaveURL(/\/files\/m\/C1$/);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Homepage hero options');
        await expect(main(page).getByRole('listitem').locator('bdi:last-child')).toHaveText(
          heroes.Files.map((f) => f.Name),
        );
        await fits(page);
        await main(page).getByRole('link', { name: 'Back to files' }).click();
        await expect(page).toHaveURL(/\/files$/);
      });

      test('with nothing to show, it says what will come', async ({ page }) => {
        await fakeApi(page);
        await page.goto('/files');
        await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Files');
        await expect(main(page).getByRole('heading', { level: 2 })).toHaveText('No files yet');
        await expect(
          main(page).getByText(
            'Documents, images, video and audio that an agent shows you appear here.',
          ),
        ).toBeVisible();
      });
    });
  }
}

test('an untitled collection is called by its first file', async ({ page }) => {
  await withFiles(page, { media: [like('C1', { Title: '' })], documents: [] });
  await page.goto('/files');
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(
    'hero-linen.jpg and 5 more',
  );
  await row(page, /^hero-linen\.jpg and 5 more/).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('hero-linen.jpg and 5 more');
});

test('four files or fewer are all there, with no number after them', async ({ page }) => {
  const media = [like('C1', { Files: heroes.Files.slice(0, 4) })];
  await withFiles(page, { media, documents: [] });
  await page.goto('/files');
  await expect(thumbs(page)).toHaveCount(4);
  await expect(main(page).getByText(/^\+\d/)).toHaveCount(0);
});

test('a video’s thumbnail is a still of it, and a sound’s an icon', async ({ page }) => {
  const media = [like('C1', { Files: files('checkout-demo.mp4', 'order-placed.mp3') })];
  const api = await withFiles(page, { media, documents: [] });
  await page.goto('/files');
  await expect(thumbs(page)).toHaveCount(2);
  const video = thumbs(page).nth(0).locator('video');
  // A frame of it is there, which the app's policy has to allow too, and it isn't playing.
  await expect
    .poll(() =>
      video.evaluate((v: HTMLVideoElement) => v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth),
    )
    .toBe(180);
  expect(
    await video.evaluate((v: HTMLVideoElement) => [v.paused, v.muted, v.playsInline, v.controls]),
  ).toEqual([true, true, true, false]);
  await expect(thumbs(page).nth(1).locator('svg')).toBeVisible();
  // The sound itself isn't asked for.
  expect(api.documentRequests.filter((r) => r.includes('order-placed'))).toEqual([]);
});

test('thumbnails far below the screen are not asked for until it nears them', async ({ page }) => {
  const media = Array.from({ length: 40 }, (_, i) =>
    like(`C${i}`, { Files: files('checkout-demo.mp4', 'hero-linen.jpg') }),
  );
  const api = await withFiles(page, { media, documents: [] });
  await page.goto('/files');
  const asked = (id: string) => api.documentRequests.filter((r) => r.startsWith(`/d/${id}/`));
  await expect.poll(() => asked('C0').length).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(300);
  expect(asked('C39')).toEqual([]);
  await main(page).getByRole('link').last().scrollIntoViewIfNeeded();
  await expect.poll(() => asked('C39').length).toBeGreaterThanOrEqual(2);
});

test('a set that is shown again loads its thumbnails afresh', async ({ page }) => {
  const api = await withFiles(page, { documents: [] });
  await page.goto('/files');
  await loaded(page);
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  const Opened = '2026-11-27T14:25:00Z';
  api.state.media = [like('C1', { Opened })];
  await api.send(envelope(2, { kind: 'config' }));
  await expect
    .poll(() => api.documentRequests)
    .toContain(`/d/C1/1/hero-linen.jpg?v=${encodeURIComponent(Opened)}`);
});

// A set stays in the list while its server is away, and its files are then refused.
test('a picture or video that fails leaves an icon, and is tried again once its server is back', async ({
  page,
}) => {
  const media = [
    like('C1', {
      Server: 'build-box',
      Files: files('hero-linen.jpg', 'checkout-demo.mp4', 'hero-stack.jpg'),
    }),
  ];
  const box = (status: string) => ({ 'build-box': { status } }) as unknown as State['servers'];
  const api = await withFiles(page, { media, documents: [], servers: box('disconnected') });
  const [image, video] = ['/d/C1/1/hero-linen.jpg', '/d/C1/2/checkout-demo.mp4'];
  api.mediaStatus[image] = 503;
  api.mediaStatus[video] = 503;
  await page.goto('/files');
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  await expect(thumbs(page)).toHaveCount(3);
  for (const i of [0, 1]) {
    await expect(thumbs(page).nth(i).locator('svg')).toBeVisible();
    await expect(thumbs(page).nth(i).locator('img, video')).toHaveCount(0);
  }
  await expect(thumbs(page).nth(2).locator('img')).toBeVisible();

  // More news of the same set doesn't ask for them again.
  const asked = (path: string) => api.documentRequests.filter((r) => r.startsWith(path)).length;
  const before = [asked(image), asked(video)];
  api.mediaStatus = {};
  api.state.media = [{ ...media[0], Title: 'Still away' }];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText('Still away');
  await page.waitForTimeout(200);
  expect([asked(image), asked(video)]).toEqual(before);

  api.state.servers = box('connected');
  await api.send(envelope(3, { kind: 'config' }));
  await loaded(page);
  await expect(thumbs(page).locator('img')).toHaveCount(2);
  await expect(thumbs(page).nth(1).locator('video')).toHaveCount(1);
  await expect
    .poll(() =>
      thumbs(page)
        .nth(1)
        .locator('video')
        .evaluate((v: HTMLVideoElement) => v.videoWidth),
    )
    .toBe(180);
});

// Sets on this machine and on a server that stays connected: it is the app that lost the core.
for (const [how, lose] of [
  ['the app reaches the core again', (_: Page, api: FakeApi) => api.drop()],
  [
    'the app is shown again, and says live throughout',
    (page: Page) =>
      page.evaluate(() => {
        for (const now of ['hidden', 'visible']) {
          Object.defineProperty(document, 'visibilityState', { value: now, configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        }
      }),
  ],
] as const) {
  test(`what failed is tried again once ${how}`, async ({ page }) => {
    const Files = files('hero-linen.jpg', 'checkout-demo.mp4');
    const media = [like('C1', { Files }), like('C2', { Files, Server: 'build-box' })];
    const servers = { 'build-box': { status: 'connected' } } as unknown as State['servers'];
    const api = await withFiles(page, { media, documents: [], servers });
    for (const id of ['C1', 'C2']) {
      api.mediaStatus[`/d/${id}/1/hero-linen.jpg`] = 503;
      api.mediaStatus[`/d/${id}/2/checkout-demo.mp4`] = 503;
    }
    await page.goto('/files');
    await expect.poll(() => api.streams()).toBe(1);
    await expect(thumbs(page).locator('svg')).toHaveCount(4);
    // Whatever was tried again as the stream first opened has failed too.
    await page.waitForTimeout(300);
    await expect(thumbs(page).locator('svg')).toHaveCount(4);
    api.mediaStatus = {};
    await lose(page, api);
    await expect.poll(() => api.streams(), { timeout: 10_000 }).toBe(2);
    await expect(thumbs(page).locator('img')).toHaveCount(2);
    await expect(thumbs(page).locator('video')).toHaveCount(2);
    await expect(thumbs(page).locator('svg')).toHaveCount(0);
    await loaded(page);
  });
}

test('a failed video far from the screen is tried again only once it is near', async ({ page }) => {
  const Files = files('checkout-demo.mp4');
  const media = Array.from({ length: 40 }, (_, i) => like(`C${i}`, { Files }));
  media[39].Server = 'build-box';
  const box = (status: string) => ({ 'build-box': { status } }) as unknown as State['servers'];
  const api = await withFiles(page, { media, documents: [], servers: box('disconnected') });
  const path = '/d/C39/1/checkout-demo.mp4';
  api.mediaStatus[path] = 503;
  const asked = () => api.documentRequests.filter((r) => r.startsWith(path)).length;
  await page.goto('/files');
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  const last = main(page).getByRole('link').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator('[data-thumb] svg')).toBeVisible();
  await main(page).getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
  await expect(last).not.toBeInViewport();
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const before = asked();
  api.mediaStatus = {};
  api.state.servers = box('connected');
  await api.send(envelope(2, { kind: 'config' }));
  // The icon goes, as it is to be tried again, but nothing is asked for yet.
  await expect(last.locator('[data-thumb] svg')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(asked()).toBe(before);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(asked).toBeGreaterThan(before);
  await expect(last.locator('video')).toHaveCount(1);
});

test('a picture that failed is tried again when the set is shown again', async ({ page }) => {
  const media = [like('C1', { Files: files('hero-linen.jpg') })];
  const api = await withFiles(page, { media, documents: [] });
  api.mediaStatus['/d/C1/1/hero-linen.jpg'] = 404;
  await page.goto('/files');
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  await expect(thumbs(page).locator('svg')).toBeVisible();
  api.mediaStatus = {};
  api.state.media = [{ ...media[0], Opened: '2026-11-27T14:25:00Z' }];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(thumbs(page).locator('img')).toHaveCount(1);
  await loaded(page);
});

test('a set shown again in another order never keeps a picture under another file', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The same name from two folders is two files.
  const [linen, stack] = files('hero-linen.jpg', 'hero-stack.jpg');
  const Files = [linen, stack, { ...linen, Path: '/elsewhere/hero-linen.jpg' }];
  const api = await withFiles(page, { media: [like('C1', { Files })], documents: [] });
  await page.goto('/files');
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  await expect(thumbs(page).locator('img')).toHaveCount(3);
  await loaded(page);
  await thumbs(page)
    .locator('img')
    .evaluateAll((all) => all.forEach((i) => i.setAttribute('data-before', '')));
  const Opened = '2026-11-27T14:25:00Z';
  api.state.media = [like('C1', { Files: [stack, linen, Files[2]], Opened })];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(thumbs(page).first().locator('img')).toHaveAttribute('src', /hero-stack/);
  await expect(thumbs(page).locator('img')).toHaveCount(3);
  await expect(thumbs(page).locator('[data-before]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a video far from the screen is asked for again only once it is near', async ({ page }) => {
  const media = Array.from({ length: 40 }, (_, i) =>
    like(`C${i}`, { Files: files('checkout-demo.mp4') }),
  );
  const api = await withFiles(page, { media, documents: [] });
  const asked = (v: string) =>
    api.documentRequests.filter(
      (r) => r.startsWith('/d/C39/') && r.endsWith(`?v=${encodeURIComponent(v)}`),
    ).length;
  await page.goto('/files');
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  const last = main(page).getByRole('link').last();
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => asked(heroes.Opened)).toBeGreaterThan(0);
  await main(page).getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
  await expect(last).not.toBeInViewport();
  // The browser says that the row has left a frame later.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  // Older than the rest, so that it stays the last.
  const Opened = '2026-11-27T14:19:00Z';
  api.state.media = [...media.slice(0, 39), { ...media[39], Title: 'Again', Opened }];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(main(page).getByRole('heading', { level: 2 }).last()).toHaveText('Again');
  await page.waitForTimeout(300);
  expect(asked(Opened)).toBe(0);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => asked(Opened)).toBeGreaterThan(0);
});

test('a document’s name and folder show what they hide, and its link is untouched', async ({
  page,
}) => {
  const Path = 'pl\u202eans/a\u200bb.md';
  const documents = [
    { ...trees[1], Root: '/src/st\u200bore', Docs: [{ Path, Opened: '2026-11-27T10:00:00Z' }] },
  ];
  await withFiles(page, { media: [], documents });
  await page.goto('/files');
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText('st<U+200B>ore');
  await expect(main(page).getByText('/src/st<U+200B>ore')).toBeVisible();
  const link = row(page, /a<U\+200B>b\.md/);
  await expect(link).toContainText('pl<U+202E>ans');
  await expect(link).toHaveAttribute(
    'href',
    `/files/d/T1/${Path.split('/').map(encodeURIComponent).join('/')}`,
  );
});

test('ten configs at once lead to one more read of the session', async ({ page }) => {
  const api = await withFiles(page);
  const reads = (path: string) => api.requests.filter((r) => r.path === path).length;
  await page.goto('/files');
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  const before = { session: reads('/api/v1/session'), state: reads('/api/v1/state') };
  api.state.media = [like('C1', { Title: 'Homepage heroes, again' })];
  await api.send(...Array.from({ length: 10 }, (_, i) => envelope(2 + i, { kind: 'config' })));
  await expect(main(page).getByRole('heading', { level: 2 }).first()).toHaveText(
    'Homepage heroes, again',
  );
  await expect.poll(() => reads('/api/v1/session')).toBe(before.session + 1);
  await page.waitForTimeout(300);
  expect(reads('/api/v1/session')).toBe(before.session + 1);
  expect(reads('/api/v1/state')).toBe(before.state + 1);
});

test('a core from before media lists its documents, and no collection', async ({ page }) => {
  const api = await withFiles(page);
  delete (api.state as Partial<State>).media;
  await page.goto('/files');
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['api', 'storefront']);
  await page.goto('/files/m/C1');
  await expect(main(page).getByText('These files aren’t served any more')).toBeVisible();
});

test('a collection that isn’t served says so, and leads back to Files', async ({ page }) => {
  const api = await withFiles(page);
  await page.goto('/files/m/C9');
  await expect(main(page).getByText('These files aren’t served any more')).toBeVisible();
  await main(page).getByRole('link', { name: 'Go to files' }).click();
  await expect(page).toHaveURL(/\/files$/);
  // One that stops being served while it is open says the same.
  await row(page, /^Homepage hero options/).click();
  await expect(main(page).getByRole('listitem')).toHaveCount(6);
  await expect.poll(() => api.streams()).toBeGreaterThan(0);
  api.state.media = [];
  await api.send(envelope(2, { kind: 'config' }));
  await expect(main(page).getByText('These files aren’t served any more')).toBeVisible();
  await expect(main(page).getByRole('listitem')).toHaveCount(0);
});

test('what an agent wrote shows what it hides, and stays apart from Nearhost’s words', async ({
  page,
}) => {
  const Title = 'a\u202eb\nc';
  const Name = `x\u200b${' '.repeat(60)}y.jpg`;
  const media = [like('C1', { Title, Files: [{ ...heroes.Files[0], Name }] })];
  await withFiles(page, { media, documents: [] });
  await page.goto('/files');
  const seen = 'a<U+202E>b<U+000A>c';
  await expect(main(page).getByRole('heading', { level: 2 }).locator('bdi')).toHaveText(seen);
  await main(page).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 }).locator('bdi')).toHaveText(seen);
  await expect(main(page).getByRole('listitem').locator('bdi').last()).toHaveText(
    'x<U+200B> y.jpg',
  );
});

test('at 320 px the list and a collection fit, with long names', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const long = 'a-very-long-name-without-any-place-to-break-it-in-two'.repeat(2);
  const media = [
    heroes,
    like('C2', { Title: '', Files: [{ ...heroes.Files[0], Name: `${long}.jpg` }] }),
  ];
  await withFiles(page, { media });
  await page.goto('/files');
  await expect(row(page, /^Homepage hero options/)).toBeVisible();
  await expect(row(page, /^Homepage hero options/).getByText(/^\+\d$/)).toBeVisible();
  await fits(page);
  // Who showed it reads on one line, below a title that leaves no room beside it.
  for (const name of ['Homepage hero options', `${long}.jpg`]) {
    const who = section(page, name).locator('.who');
    await expect(who).toHaveText('leto · Claude Code');
    expect((await who.boundingBox())!.height).toBeLessThan(30);
  }
  // Nothing in a row lies outside it.
  const out = await main(page)
    .locator('a:has([data-thumb])')
    .evaluateAll((links) =>
      links.flatMap((a) => {
        const box = a.getBoundingClientRect();
        return [...a.querySelectorAll('[data-thumb], time, svg')].filter(
          (e) => e.getBoundingClientRect().right > box.right,
        );
      }),
    );
  expect(out).toEqual([]);
  await page.goto('/files/m/C2');
  await expect(main(page).getByRole('listitem')).toHaveCount(1);
  await fits(page);
});

test('the keyboard opens a collection and scrolls a long one', async ({ page }) => {
  const many = Array.from({ length: 50 }, (_, i) => ({ ...heroes.Files[0], Name: `${i}.jpg` }));
  await withFiles(page, { media: [like('C1', { Files: many })], documents: [] });
  await page.goto('/files');
  await row(page, /^Homepage hero options, 50 files/).press('Enter');
  await expect(page).toHaveURL(/\/files\/m\/C1$/);
  await expect(main(page).getByRole('listitem').first()).toBeVisible();
  await main(page).getByRole('link', { name: 'Back to files' }).focus();
  await page.keyboard.press('Tab');
  // More of it comes as its end nears.
  await expect(async () => {
    await page.keyboard.press('End');
    await expect(main(page).getByRole('listitem').getByText('49.jpg')).toBeInViewport({
      timeout: 200,
    });
  }).toPass();
});
