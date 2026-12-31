import { expect, test, type Page } from './test.js';
import { schemes, sizes } from './sizes.js';
import { fakeApi } from './fake-api.js';
import { fakePush, type FakePushOptions } from './fake-push.js';
import { canvas } from './fixtures.js';

const enable = (page: Page) => page.getByRole('button', { name: 'Enable notifications' });
// The whole offer: its button has another name while it is turning them on.
const offer = (page: Page) => page.locator('[data-enable-notifications]');
const stopped = (page: Page) => page.getByText('Notifications stopped on this device.');
const again = (page: Page) => page.getByRole('button', { name: 'Turn on again' });
const blocked = "Notifications are blocked for Nearhost in this device's settings.";
const homeScreen =
  'To get notifications here, add Nearhost to your Home Screen: tap Share, then Add to Home Screen. Then open it from there.';

async function start(page: Page, browser: FakePushOptions = {}) {
  const push = await fakePush(page, browser);
  const api = await fakeApi(page, { state: canvas, push: {} });
  return { push, api };
}

/** Turns them on from the overview. */
async function turnedOn(page: Page) {
  const t = await start(page);
  await page.goto('/');
  await enable(page).click();
  await expect.poll(() => t.api.push.sent.length).toBe(1);
  await expect(offer(page)).toHaveCount(0);
  return t;
}

/** The app is live and has read what the core says of pushes. */
async function settled(page: Page) {
  await expect(page.locator('[data-connection="live"]')).toBeVisible();
  await page.waitForLoadState('networkidle');
}

test.describe('the overview’s offer', () => {
  test('turns them on, and is not made again', async ({ page }) => {
    const { push, api } = await turnedOn(page);
    expect(await push.asked()).toBe(1);
    expect(api.push.sent[0]).toMatchObject({
      method: 'PUT',
      path: '/api/v1/push/subscription',
      body: { endpoint: 'https://push.example.com/1', auth: 'YXV0aA', p256dh: 'BA' },
    });
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await page.reload();
    await expect.poll(() => api.push.sent.length).toBe(2);
    await expect(offer(page)).toHaveCount(0);
  });

  test('is gone for good once dismissed', async ({ page }) => {
    const { push, api } = await start(page);
    await page.goto('/');
    await expect(enable(page)).toBeVisible();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(offer(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await page.reload();
    await settled(page);
    await expect(offer(page)).toHaveCount(0);
    expect(await push.asked()).toBe(0);
    expect(api.push.sent).toEqual([]);
  });

  test('says how to get them in an iOS browser tab', async ({ page }) => {
    await start(page, { browser: 'ios-tab' });
    await page.goto('/');
    await expect(page.getByText(homeScreen)).toBeVisible();
    await expect(enable(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByText(homeScreen)).toHaveCount(0);
  });

  test('says they are blocked when the person refuses', async ({ page }) => {
    await start(page, { answer: 'denied' });
    await page.goto('/');
    await enable(page).click();
    await expect(page.getByText(blocked)).toBeVisible();
    await expect(enable(page)).toHaveCount(0);
    await expect(page.locator('[data-enable-notifications] [role="status"]')).toBeFocused();
  });

  test('declined after the core missed it, they don’t turn on later', async ({ page }) => {
    const { push, api } = await start(page);
    api.on('PUT /api/v1/push/subscription', () => ({
      status: 500,
      body: { error: 'x', title: 'The disk is full', status: 500 },
    }));
    await page.goto('/');
    await enable(page).click();
    await expect(page.getByText(/The disk is full/)).toBeVisible();
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect.poll(() => push.endpoint()).toBeNull();
    await page.reload();
    await settled(page);
    expect(await push.endpoint()).toBeNull();
  });

  test('waits visibly, and says why when the core refuses', async ({ page }) => {
    const { api } = await start(page);
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    api.on('PUT /api/v1/push/subscription', async () => {
      await held;
      return { status: 500, body: { error: 'x', title: 'The disk is full', status: 500 } };
    });
    await page.goto('/');
    await enable(page).click();
    const turning = page.getByRole('button', { name: 'Turning on…' });
    await expect(turning).toHaveAttribute('aria-disabled', 'true');
    answer();
    await expect(page.getByText("Couldn't turn on notifications: The disk is full")).toBeVisible();
    await expect(enable(page)).toBeVisible();
  });

  for (const [name, set] of [
    ['an older core', (api: Api) => void (api.push.info = undefined)],
    ['a core that is not networked', (api: Api) => void (api.push.info!.available = false)],
    [
      'a browser that is not paired',
      (api: Api) =>
        void (api.push.refuse = { status: 409, body: { error: 'x', title: 'x', status: 409 } }),
    ],
  ] as const) {
    test(`is not made with ${name}`, async ({ page }) => {
      const { api } = await start(page);
      set(api);
      await page.goto('/');
      await expect.poll(() => api.requests.filter((r) => r.path === '/api/v1/push').length).toBe(1);
      await settled(page);
      await expect(page.getByText(/notifications/i)).toHaveCount(0);
    });
  }
});

type Api = Awaited<ReturnType<typeof fakeApi>>;

test.describe('keeping them on', () => {
  test('renews a lost subscription at launch, without a tap', async ({ page }) => {
    const { push, api } = await turnedOn(page);
    await push.lose();
    await page.reload();
    await expect.poll(() => push.endpoint()).toBe('https://push.example.com/2');
    await expect.poll(() => api.push.info?.endpoint).toBe('https://push.example.com/2');
    expect(await push.asked()).toBe(1);
    await expect(stopped(page)).toHaveCount(0);
  });

  test('confirms again when the connection is back, not at a heartbeat', async ({ page }) => {
    const { api } = await turnedOn(page);
    const before = api.push.sent.length;
    await api.heartbeat();
    await api.heartbeat();
    await settled(page);
    expect(api.push.sent).toHaveLength(before);
    await api.drop();
    await expect.poll(() => api.push.sent.length).toBe(before + 1);
  });

  test('renews a lost subscription when the app is reopened', async ({ page }) => {
    const { push, api } = await turnedOn(page);
    await push.lose();
    const statuses = await watchConnection(page);
    await reopen(page);
    await expect.poll(() => api.push.info?.endpoint).toBe('https://push.example.com/2');
    // The stream was back within the grace, so the connection never stopped saying live.
    expect(await api.streams()).toBe(2);
    expect(await statuses()).toEqual([]);
  });

  test('notices when the app is reopened that they are no longer blocked', async ({ page }) => {
    const { push } = await start(page, { permission: 'denied' });
    await page.goto('/');
    await expect(page.getByText(blocked)).toBeVisible();
    await push.permit('default');
    await reopen(page);
    await expect(enable(page)).toBeVisible();
    await expect(page.getByText(blocked)).toHaveCount(0);
  });

  test('says on every screen that they stopped, and turns them on again', async ({ page }) => {
    const { push, api } = await turnedOn(page);
    await push.lose();
    await push.refuse(true);
    for (const path of [
      '/',
      '/waiting',
      '/projects',
      '/machine',
      '/projects/storefront',
      '/add/project',
    ]) {
      await page.goto(path);
      await expect(stopped(page), path).toBeVisible();
      await expect(again(page), path).toBeVisible();
    }
    await push.refuse(false);
    const before = api.push.sent.length;
    await again(page).click();
    await expect(stopped(page)).toHaveCount(0);
    expect(api.push.sent).toHaveLength(before + 1);
    await expect(page.locator('main h1')).toBeFocused();
  });

  test('says they are blocked when turning on again can’t help', async ({ page }) => {
    const { push } = await turnedOn(page);
    await push.permit('denied');
    await page.reload();
    await again(page).click();
    await expect(page.getByText(blocked)).toBeVisible();
    await expect(again(page)).toBeVisible();
  });

  test('says nothing more once signed out, and wants nothing at the next launch', async ({
    page,
  }) => {
    const { push, api } = await turnedOn(page);
    await push.lose();
    await push.refuse(true);
    await page.reload();
    await expect(stopped(page)).toBeVisible();
    api.signedOut = true;
    await api.drop();
    await expect(page.locator('[data-connection="signed-out"]')).toBeVisible();
    await expect(stopped(page)).toHaveCount(0);
    api.signedOut = false;
    await page.reload();
    await settled(page);
    await expect(stopped(page)).toHaveCount(0);
  });
});

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('the offer and the bar fit and cover nothing', async ({ page }, info) => {
        const { push } = await start(page);
        await page.goto('/');
        await expect(enable(page)).toBeVisible();
        await fits(page, ['Enable notifications', 'Not now']);
        await page.screenshot({ path: info.outputPath('offer.png') });
        await enable(page).click();
        await expect(offer(page)).toHaveCount(0);
        await push.permit('denied');
        await page.reload();
        await again(page).click();
        await expect(page.getByText(blocked)).toBeVisible();
        await fits(page, ['Turn on again']);
        // In the column between the header and the page, not over either.
        const bar = (await page.locator('[data-push-stopped]').boundingBox())!;
        const header = (await page.locator('header').boundingBox())!;
        const main = (await page.locator('main').boundingBox())!;
        expect(bar.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
        expect(main.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
        await page.screenshot({ path: info.outputPath('stopped.png') });
      });
    });
  }
}

test('both fit a 320 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { push } = await start(page);
  await page.goto('/');
  await expect(enable(page)).toBeVisible();
  await fits(page, ['Enable notifications', 'Not now']);
  await enable(page).click();
  await expect(offer(page)).toHaveCount(0);
  await push.permit('denied');
  await page.reload();
  await again(page).click();
  await expect(page.getByText(blocked)).toBeVisible();
  await fits(page, ['Turn on again']);
});

/** Leaves the app for another and comes back to it, as far as the page can tell. */
async function reopen(page: Page) {
  await page.evaluate(() => {
    let state = 'hidden';
    Object.defineProperty(document, 'visibilityState', { get: () => state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** Records what the connection says from now on. */
async function watchConnection(page: Page) {
  const seen = await page.evaluateHandle(() => {
    const said: string[] = [];
    const line = document.querySelector('[data-connection]')!;
    new MutationObserver(() => said.push(line.getAttribute('data-connection')!)).observe(line, {
      attributes: true,
      attributeFilter: ['data-connection'],
    });
    return said;
  });
  return () => seen.jsonValue();
}

/** Nothing overflows sideways, and each button named is on the screen and at least 44 px high. */
async function fits(page: Page, buttons: string[]) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBe(0);
  const width = page.viewportSize()!.width;
  for (const name of buttons) {
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    expect(box.height, name).toBeGreaterThanOrEqual(44);
    expect(box.x, name).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, name).toBeLessThanOrEqual(width);
  }
}
