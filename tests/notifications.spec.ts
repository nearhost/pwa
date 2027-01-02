import { expect, test, type Page } from './test.js';
import { schemes, sizes } from './sizes.js';
import { envelope, fakeApi, type FakeApiOptions } from './fake-api.js';
import {
  fakePush,
  keepPushes,
  wantPushes,
  watchBadge,
  watchLeaving,
  type FakePushOptions,
} from './fake-push.js';
import { canvas, notification, project, requests } from './fixtures.js';

const enable = (page: Page) => page.getByRole('button', { name: 'Enable notifications' });
// The whole offer: its button has another name while it is turning them on.
const offer = (page: Page) => page.locator('[data-enable-notifications]');
const stopped = (page: Page) => page.getByText('Notifications stopped on this device.');
const again = (page: Page) => page.getByRole('button', { name: 'Turn on again' });
const blocked = "Notifications are blocked for Nearhost in this device's settings.";
const homeScreen =
  'To get notifications here, add Nearhost to your Home Screen: tap Share, then Add to Home Screen. Then open it from there.';

async function start(page: Page, browser: FakePushOptions = {}, opts: FakeApiOptions = {}) {
  const push = await fakePush(page, browser);
  const api = await fakeApi(page, { state: canvas, push: {}, ...opts });
  return { push, api };
}

/** Turns them on from the overview. */
async function turnedOn(page: Page, opts: FakeApiOptions = {}) {
  const t = await start(page, {}, opts);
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

  test('leaves the focus with a person who went on before the answer', async ({ page }) => {
    await start(page, { answer: 'denied' });
    await page.goto('/');
    await expect(enable(page)).toBeVisible();
    await page.evaluate(() => {
      const ask = Notification.requestPermission.bind(Notification);
      Notification.requestPermission = () =>
        new Promise((resolve) => window.addEventListener('answer', () => resolve(ask())));
    });
    await enable(page).click();
    const filter = page.getByRole('searchbox');
    await filter.focus();
    await page.evaluate(() => void window.dispatchEvent(new Event('answer')));
    await expect(page.getByText(blocked)).toBeVisible();
    await expect(filter).toBeFocused();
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
    // Paired again, it is a new device, of which the core has nothing.
    api.push.info!.endpoint = '';
    api.signedOut = false;
    await page.reload();
    await settled(page);
    await expect(stopped(page)).toHaveCount(0);
  });

  test('signed out, takes no more pushes; paired again, offers them again', async ({ page }) => {
    const { push, api } = await turnedOn(page);
    await push.deliver({ id: 'a' });
    api.signedOut = true;
    await api.drop();
    await expect(page.locator('[data-connection="signed-out"]')).toBeVisible();
    await expect.poll(() => push.endpoint()).toBeNull();
    await expect.poll(() => push.delivered()).toEqual([]);
    // The core has nothing of the device that is paired then.
    api.push.info!.endpoint = '';
    api.signedOut = false;
    await page.reload();
    await expect(enable(page)).toBeVisible();
    expect(api.push.sent).toHaveLength(1);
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

const signIn = 'https://device.sso.example.com/?user_code=ABCD-EFGH';
const inSafari = `x-safari-${signIn}`;
const aws = notification('aws', 1, { title: 'Sign in to AWS', link: signIn, app: 'aws' });
const rows = (page: Page) => page.locator('[data-notification]');
const dots = (page: Page) => page.locator('[data-unread]');
const detail = (page: Page) => page.locator('[data-notification-detail]');
const titles = (page: Page) => page.locator('[data-notification] .title');
const marked = (api: Api) =>
  api.requests.filter((r) => r.path === '/api/v1/notifications/read').map((r) => r.body);

/** The app installed on an iPhone, and a core with these notifications. */
async function installed(page: Page, opts: FakeApiOptions = {}) {
  await fakePush(page, { browser: 'ios-app' });
  const left = await watchLeaving(page);
  const api = await fakeApi(page, { state: canvas, push: {}, notifications: [aws], ...opts });
  return { api, left };
}

test.describe('the page', () => {
  test('lists them newest first, and follows the stream', async ({ page }) => {
    const { api } = await installed(page, {
      notifications: [
        notification('b', 2, {
          title: 'Backup failed',
          body: 'outreach-backup exited 1',
          priority: 'high',
          key: 'nightly',
        }),
        notification('a', 200, { read: true, source: { kind: 'token', name: 'nearhost' } }),
      ],
    });
    await page.goto('/notifications');
    await expect(titles(page)).toHaveText(['Backup failed', 'Title a']);
    await expect(rows(page).first()).toContainText('outreach-backup exited 1');
    await expect(rows(page).first()).toContainText('2 min ago');
    await expect(rows(page).first()).toContainText('backup on mini · High');
    await expect(rows(page).last()).toContainText('backup via nearhost (a token)');
    await expect(dots(page)).toHaveCount(1);

    const come = (n: ReturnType<typeof notification>, seq: number) =>
      api.send(envelope(seq, { kind: 'notification', notification: n }));
    await come(notification('c', 1), 2);
    await expect(titles(page)).toHaveText(['Title c', 'Backup failed', 'Title a']);
    await come(notification('d', 0, { title: 'Backup is back', key: 'nightly' }), 3);
    await expect(titles(page)).toHaveText(['Backup is back', 'Title c', 'Title a']);
    await expect(dots(page)).toHaveCount(2);
    // Read on another device.
    await api.send(envelope(4, { kind: 'read', ids: ['d'] }));
    await expect(dots(page)).toHaveCount(1);
    expect(marked(api)).toEqual([]);
  });

  test('shows one missed while the app was hidden, though the connection never broke', async ({
    page,
  }) => {
    const { api } = await installed(page);
    await page.goto('/notifications');
    await expect(rows(page)).toHaveCount(1);
    const said = await watchConnection(page);
    api.notifications!.unshift(notification('missed', 0));
    await reopen(page);
    await expect(titles(page)).toHaveText(['Title missed', 'Sign in to AWS']);
    expect(await said()).not.toContain('lost');
    await expect(page.locator('[data-connection]')).toHaveText('Live');
  });

  test('marks all read, and the badge goes with the dots', async ({ page }) => {
    const { api } = await installed(page, {
      state: { ...canvas, unread: 2 },
      notifications: [aws, notification('b', 5)],
    });
    await page.goto('/notifications');
    const item = page
      .getByRole('navigation', { name: 'Nearhost' })
      .getByRole('link', { name: /^Notifications/ });
    await expect(item).toHaveAccessibleName('Notifications 2 unread');
    // By keyboard, as its focus is the point: WebKit gives a button none when it is clicked.
    await page.getByRole('button', { name: 'Mark all read' }).focus();
    await page.keyboard.press('Enter');
    await expect(dots(page)).toHaveCount(0);
    await expect(item).toHaveAccessibleName('Notifications');
    await expect.poll(() => marked(api)).toEqual([{ ids: ['aws', 'b'] }]);
    await expect(page.getByRole('button', { name: 'Mark all read' })).toBeFocused();
  });

  test('opens a row’s detail, marks it read, and goes nowhere by itself', async ({ page }) => {
    const { api, left } = await installed(page, {
      notifications: [
        { ...aws, body: 'First line\n  second line <b>not bold</b>' },
        notification('b', 5, { link: '/waiting' }),
      ],
    });
    await page.goto('/notifications');
    await page.getByRole('link', { name: /Sign in to AWS/ }).click();
    await expect(page).toHaveURL(/\/notifications\?open=aws&core=core-1$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to AWS');
    await expect(detail(page).locator('.body')).toHaveText(
      'First line\n  second line <b>not bold</b>',
      { useInnerText: true },
    );
    await expect(detail(page)).toContainText('device.sso.example.com');
    await expect.poll(() => marked(api)).toEqual([{ ids: ['aws'] }]);
    await page.getByRole('link', { name: 'All notifications' }).click();
    await expect(dots(page)).toHaveCount(1);
    await page.getByRole('link', { name: /Title b/ }).click();
    await page.getByRole('link', { name: 'Open in Nearhost' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Waiting for you');
    expect(await left()).toEqual([]);
  });

  test('keeps its rows and place when the connection drops', async ({ page }) => {
    const { api } = await installed(page, {
      notifications: Array.from({ length: 60 }, (_, i) => notification(`n${i}`, i + 1)),
    });
    await page.goto('/notifications');
    await expect(rows(page)).toHaveCount(60);
    // Storage that never answers: the rows mustn't wait for it.
    await page.evaluate(() => {
      IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest;
      window.scrollTo(0, 1500);
      const least = { rows: 60 };
      (window as unknown as { least: typeof least }).least = least;
      new MutationObserver(() => {
        const n = document.querySelectorAll('[data-notification]').length;
        least.rows = Math.min(least.rows, n);
      }).observe(document.body, { childList: true, subtree: true });
    });
    api.on('GET /api/v1/state', () => ({ status: 502, body: { title: 'x', status: 502 } }));
    await api.drop();
    await expect(page.getByText("Can't reach leto.")).toBeAttached();
    await page.waitForTimeout(2_500);
    const after = await page.evaluate(() => ({
      rows: (window as unknown as { least: { rows: number } }).least.rows,
      y: window.scrollY,
    }));
    expect(after.rows).toBe(60);
    expect(after.y).toBeGreaterThan(1300);
  });

  test('says so when what this device kept can’t be read', async ({ page }) => {
    await page.addInitScript(() => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('No', 'UnknownError');
      };
    });
    await installed(page);
    await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
    await page.goto('/notifications');
    await expect(
      page.getByText("The notifications kept on this device couldn't be read."),
    ).toBeVisible();
    await expect(page.getByText('kept no notifications')).toHaveCount(0);
    await page.goto('/notifications?open=aws');
    await expect(
      page.getByText("the notifications kept on this device couldn't be read."),
    ).toBeVisible();
  });

  test('says there are none yet', async ({ page }) => {
    await installed(page, { notifications: [] });
    await page.goto('/notifications');
    await expect(page.getByText('No notifications yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark all read' })).toHaveCount(0);
  });

  test('says an older core has none, and has no section for them', async ({ page }) => {
    await installed(page, { push: undefined, notifications: undefined });
    await page.goto('/notifications');
    await expect(page.getByText(/leto runs a version of Nearhost that is too old/)).toBeVisible();
    await expect(page.locator('nav a[href="/notifications"]')).toHaveCount(0);
  });

  test('says why they can’t be read, and tries again', async ({ page }) => {
    const { api } = await installed(page);
    let full = true;
    api.on('GET /api/v1/notifications', () =>
      full
        ? { status: 500, body: { error: 'x', title: 'The disk is full', status: 500 } }
        : { body: { notifications: [aws], unread: 1 } },
    );
    await page.goto('/notifications');
    await expect(page.getByText("Couldn't read the notifications: The disk is full")).toBeVisible();
    full = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(rows(page)).toHaveCount(1);
  });

  test('offers to turn them on, or says why this device can’t', async ({ page }) => {
    const { api } = await installed(page);
    await page.goto('/notifications');
    await expect(enable(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0);
    api.push.info!.available = false;
    await page.reload();
    await expect(offer(page)).toContainText("leto doesn't serve the network");
    await expect(rows(page)).toHaveCount(1);
    api.push.refuse = { status: 409, body: { error: 'x', title: 'x', status: 409 } };
    await page.reload();
    await expect(offer(page)).toContainText('Only a paired device can be notified');
  });
});

test.describe('a tap on a pushed notification', () => {
  test('goes on to Safari once, not at a reload, a return or another page', async ({ page }) => {
    const { api, left } = await installed(page);
    await page.goto('/notifications?open=aws&go');
    const once = [{ to: inSafari, from: '/notifications?open=aws' }];
    await expect.poll(left).toEqual(once);
    await expect(detail(page)).toBeVisible();
    await expect(page).toHaveURL(/\/notifications\?open=aws$/);
    await expect.poll(() => marked(api)).toEqual([{ ids: ['aws'] }]);

    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await page.reload();
    await expect(detail(page)).toBeVisible();
    await settled(page);
    await page.getByRole('link', { name: 'All notifications' }).click();
    await expect(rows(page)).toHaveCount(1);
    await page.goBack();
    await expect(detail(page)).toBeVisible();
    await settled(page);
    expect(await left()).toEqual(once);

    // A second tap is a new visit.
    await page.goto('/notifications?open=aws&go');
    await expect.poll(left).toHaveLength(2);
  });

  test('goes by the stored one at once, before the core answers', async ({ page }) => {
    const { api, left } = await installed(page, { notifications: [] });
    await page.goto('/');
    await settled(page);
    await keepPushes(page, [{ v: 1, ...aws, body: 'The first', cut: true }]);
    const never = new Promise<never>(() => {});
    api.on('GET /api/v1/state', () => never);
    api.on('GET /api/v1/notifications', () => never);
    await page.goto('/notifications?open=aws&go');
    await expect.poll(left).toEqual([{ to: inSafari, from: '/notifications?open=aws' }]);
    await expect(detail(page)).toContainText('The first');
    await expect(detail(page)).toContainText('The rest shows once leto answers.');
  });

  test('marks it as read as it goes on, though the list never comes', async ({ page }) => {
    const { api, left } = await installed(page);
    await page.goto('/');
    await settled(page);
    await keepPushes(page, [{ v: 1, ...aws }]);
    const never = new Promise<never>(() => {});
    // Without the state no stream attaches, which would tell the core again what it hasn't confirmed.
    api.on('GET /api/v1/state', () => never);
    api.on('GET /api/v1/notifications', () => never);
    await page.goto('/notifications?open=aws&core=core-1&go');
    await expect
      .poll(left)
      .toEqual([{ to: inSafari, from: '/notifications?open=aws&core=core-1' }]);
    await expect.poll(() => marked(api)).toEqual([{ ids: ['aws'] }]);
  });

  test('asks the core for a link the push left out, and for the rest of the text', async ({
    page,
  }) => {
    const { api, left } = await installed(page, { notifications: [] });
    await page.goto('/');
    await settled(page);
    await keepPushes(page, [
      { v: 1, ...aws, link: undefined, body: 'The first', cut: true },
      { v: 1, ...notification('plain', 3), body: 'Short', cut: true },
    ]);
    api.notifications = [
      { ...aws, body: 'The first and the rest' },
      notification('plain', 3, { body: 'Short and the rest' }),
    ];
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    api.on('GET /api/v1/notifications', async () => {
      await held;
      return { body: { notifications: api.notifications, unread: 0 } };
    });
    await page.goto('/notifications?open=aws&go');
    await expect(detail(page)).toContainText('The first');
    expect(await left()).toEqual([]);
    answer();
    await expect.poll(left).toEqual([{ to: inSafari, from: '/notifications?open=aws' }]);
    await expect(detail(page)).toContainText('The first and the rest');
    // Without one on the core either, it is only shown.
    await page.goto('/notifications?open=plain&go');
    await expect(detail(page)).toContainText('Short and the rest');
    await settled(page);
    expect(await left()).toHaveLength(1);
  });

  test.describe('whose first request fails', () => {
    const waits = (page: Page) => page.getByText('Its link opens as soon as leto answers.');

    /** The tap: the network is still waking, so nothing answers until wake. */
    async function asleep(page: Page) {
      await page.addInitScript(() =>
        localStorage.setItem(
          'nearhost.lastAnswered',
          JSON.stringify({ machine: 'leto', at: new Date().toISOString() }),
        ),
      );
      await page.clock.install();
      const t = await installed(page, {
        notifications: [aws, notification('b', 2, { link: 'https://b.example.com/' })],
      });
      let awake = false;
      await page.route('**/api/**', (route) =>
        awake ? route.fallback() : route.abort('internetdisconnected'),
      );
      await page.goto('/notifications?open=aws&go');
      await expect(waits(page)).toBeVisible();
      expect(await t.left()).toEqual([]);
      const wake = async () => {
        awake = true;
        await page.clock.fastForward(10_000);
        await expect(page.locator('[data-connection]')).toHaveText('Live');
        await settled(page);
      };
      return { ...t, wake };
    }

    test('goes once the core answers, and once only', async ({ page }) => {
      const { api, left, wake } = await asleep(page);
      await wake();
      const once = [{ to: inSafari, from: '/notifications?open=aws' }];
      await expect.poll(left).toEqual(once);
      await expect(waits(page)).toHaveCount(0);
      await api.drop();
      await page.clock.fastForward(10_000);
      await settled(page);
      expect(await left()).toEqual(once);
    });

    test('goes for a push whose link was left out', async ({ page }) => {
      const { left, wake } = await asleep(page);
      await keepPushes(page, [{ v: 1, ...aws, link: undefined, body: 'The first', cut: true }]);
      await page.goto('/notifications?open=aws&go');
      await expect(detail(page)).toContainText(
        'Asking leto for the rest. If it has a link, that opens as soon as leto answers.',
      );
      expect(await left()).toEqual([]);
      await wake();
      await expect.poll(left).toEqual([{ to: inSafari, from: '/notifications?open=aws' }]);
    });

    test('not once the page was left', async ({ page }) => {
      const { left, wake } = await asleep(page);
      await page.getByRole('link', { name: 'All notifications' }).click();
      await wake();
      await expect(rows(page)).toHaveCount(2);
      expect(await left()).toEqual([]);
    });

    test('not once the app was hidden', async ({ page }) => {
      const { left, wake } = await asleep(page);
      await reopen(page);
      await expect(waits(page)).toHaveCount(0);
      await wake();
      await expect(detail(page)).toBeVisible();
      expect(await left()).toEqual([]);
    });

    test('not after the limit', async ({ page }) => {
      const { left, wake } = await asleep(page);
      await page.clock.fastForward(20_000);
      await expect(
        page.getByText("Can't reach leto, and this device hasn't kept that notification."),
      ).toBeVisible();
      await wake();
      await expect(detail(page)).toBeVisible();
      expect(await left()).toEqual([]);
    });

    test('only to the newer of two taps', async ({ page }) => {
      const { left, wake } = await asleep(page);
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '/notifications?open=b&go';
        document.body.append(a);
        a.click();
        a.remove();
      });
      await expect(page).toHaveURL(/open=b$/);
      await wake();
      await expect
        .poll(left)
        .toEqual([{ to: 'x-safari-https://b.example.com/', from: '/notifications?open=b' }]);
    });

    test('looks on the device once more before it gives up', async ({ page }) => {
      const { left } = await asleep(page);
      await keepPushes(page, [{ v: 1, ...aws }]);
      await page.clock.fastForward(20_000);
      await expect.poll(left).toEqual([{ to: inSafari, from: '/notifications?open=aws' }]);
    });
  });

  test('follows no go in a sender’s link', async ({ page }) => {
    const { left } = await installed(page, {
      notifications: [aws, notification('a', 1, { link: '/notifications?open=aws&go' })],
    });
    await page.goto('/notifications?open=a');
    const open = page.getByRole('link', { name: 'Open in Nearhost' });
    await expect(open).toHaveAttribute('href', '/notifications?open=aws');
    await open.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to AWS');
    await settled(page);
    expect(await left()).toEqual([]);
  });

  test('doesn’t go once the person has left the page', async ({ page }) => {
    const { api, left } = await installed(page);
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    api.on('GET /api/v1/notifications', async () => {
      await held;
      return { body: { notifications: [aws], unread: 1 } };
    });
    await page.goto('/notifications?open=aws&go');
    await expect(page.getByText('Looking for it…')).toBeVisible();
    await page.getByRole('link', { name: 'All notifications' }).click();
    answer();
    await expect(rows(page)).toHaveCount(1);
    await settled(page);
    expect(await left()).toEqual([]);
  });

  // The core answers in the very moment the person leaves, before the page has changed: SvelteKit
  // takes a frame and more to begin a navigation after the click.
  for (const how of ['a link', 'going back'] as const) {
    test(`doesn’t go once ${how} has taken the person away`, async ({ page }) => {
      await page.addInitScript(() => {
        const plain = window.fetch;
        const held = new Promise<void>((release) => Object.assign(window, { release }));
        window.fetch = async (...args) => {
          const answer = await plain(...args);
          if (String(args[0]).endsWith('/v1/notifications')) await held;
          return answer;
        };
      });
      const { left } = await installed(page);
      await page.goto('/waiting');
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '/notifications?open=aws&go';
        document.body.append(a);
        a.click();
        a.remove();
      });
      await expect(page.getByText('Looking for it…')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.evaluate((link) => {
        const { release } = window as unknown as { release: () => void };
        if (link) {
          document.querySelector<HTMLElement>('main a[href="/notifications"]')!.click();
          release();
        } else {
          addEventListener('popstate', () => release());
          history.back();
        }
      }, how === 'a link');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        how === 'a link' ? 'Notifications' : 'Waiting for you',
      );
      await settled(page);
      expect(await left()).toEqual([]);
    });
  }

  test('goes from a link followed in the open app too', async ({ page }) => {
    const { left } = await installed(page);
    await page.goto('/notifications');
    await expect(rows(page)).toHaveCount(1);
    // The router takes a link's click, wherever the link came from.
    const tap = () =>
      page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '/notifications?open=aws&go';
        document.body.append(a);
        a.click();
        a.remove();
      });
    await tap();
    await expect.poll(left).toEqual([{ to: inSafari, from: '/notifications?open=aws' }]);
    await tap();
    await expect.poll(left).toHaveLength(2);
    await page.goBack();
    await settled(page);
    expect(await left()).toHaveLength(2);
  });

  test('takes no link from the address, and says the notification is gone', async ({ page }) => {
    const { left } = await installed(page);
    await page.goto(
      `/notifications?open=unknown&go&link=${encodeURIComponent('https://evil.dev')}`,
    );
    await expect(page.getByText('That notification is no longer kept.')).toBeVisible();
    await settled(page);
    expect(await left()).toEqual([]);
  });

  test('goes to no link the app wouldn’t open', async ({ page }) => {
    const { left } = await installed(page, {
      notifications: [
        notification('a', 1, { link: 'javascript:alert(1)' }),
        notification('b', 1, { link: '/waiting' }),
      ],
    });
    for (const id of ['a', 'b']) {
      await page.goto(`/notifications?open=${id}&go`);
      await expect(detail(page)).toBeVisible();
      await settled(page);
    }
    expect(await left()).toEqual([]);
  });

  test('goes nowhere on a device that isn’t signed in', async ({ page }) => {
    const { left } = await installed(page, { signedOut: true });
    await page.goto('/notifications?open=aws&go');
    await expect(page.locator('[data-connection]')).toHaveText('Not paired');
    await expect(detail(page)).toHaveCount(0);
    expect(await left()).toEqual([]);
  });

  test('goes to the link itself where that leaves the app', async ({ page }) => {
    const left = await watchLeaving(page);
    await fakeApi(page, { state: canvas, notifications: [aws] });
    await page.goto('/notifications?open=aws&go');
    await expect.poll(left).toEqual([{ to: signIn, from: '/notifications?open=aws' }]);
    const open = page.getByRole('link', { name: 'Open link' });
    await expect(open).toHaveAttribute('href', signIn);
    await expect(page.getByRole('link', { name: 'Open in Safari' })).toHaveCount(0);
  });
});

test.describe('the ways to open a link', () => {
  /** Stands in for the share sheet and the clipboard; share is what the sheet comes to. */
  async function device(page: Page, share: 'shared' | 'cancelled' | 'none', clipboard = true) {
    await page.addInitScript(
      ([how, copies]) => {
        const did = ((window as unknown as { did: unknown[] }).did = [] as unknown[]);
        if (how === 'none') Reflect.deleteProperty(Navigator.prototype, 'share');
        else {
          Object.defineProperty(navigator, 'share', {
            configurable: true,
            value: (data: ShareData) => {
              did.push(data);
              return how === 'shared'
                ? Promise.resolve()
                : Promise.reject(new DOMException('Closed', 'AbortError'));
            },
          });
        }
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: (text: string) => {
              if (!copies) return Promise.reject(new DOMException('No', 'NotAllowedError'));
              did.push(text);
              return Promise.resolve();
            },
          },
        });
      },
      [share, clipboard] as const,
    );
    await installed(page);
    await page.goto('/notifications?open=aws');
    await expect(detail(page)).toBeVisible();
    return () => page.evaluate(() => (window as unknown as { did: unknown[] }).did);
  }
  const shareButton = (page: Page) => page.getByRole('button', { name: 'Share' });

  test('Open in Safari is a plain link to Safari’s scheme', async ({ page }) => {
    await device(page, 'none');
    const open = page.getByRole('link', { name: 'Open in Safari' });
    await expect(open).toHaveAttribute('href', inSafari);
    await expect(open).not.toHaveAttribute('target');
    await expect(shareButton(page)).toHaveCount(0);
  });

  test('Share gives the link itself, and Copy link says Copied', async ({ page }) => {
    const did = await device(page, 'shared');
    await shareButton(page).click();
    await expect.poll(did).toEqual([{ url: signIn }]);
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await did()).toEqual([{ url: signIn }, signIn]);
  });

  test('a cancelled share is no error', async ({ page }) => {
    const did = await device(page, 'cancelled');
    await shareButton(page).click();
    await expect.poll(did).toHaveLength(1);
    await expect(page.getByText(/couldn't/i)).toHaveCount(0);
  });

  test('shows the link, selected, when it can’t be copied', async ({ page }) => {
    await device(page, 'none', false);
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByText("Couldn't copy it. The link is selected:")).toBeVisible();
    expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe(signIn);
  });
});

// What a sender may write at its longest, with nowhere to break.
const long = notification('long', 90, {
  title: 'W'.repeat(200),
  body: `${'x'.repeat(400)}\n\n${'A line of text. '.repeat(40)}`,
  priority: 'high',
  app: 'a'.repeat(64),
  source: { kind: 'machine', name: 'm'.repeat(60) },
  link: `https://${'h'.repeat(60)}.${'i'.repeat(60)}.example.com/`,
});

for (const [name, viewport] of [
  ...sizes.map((s) => [s.name, s.viewport] as const),
  ['a 320 px screen', { width: 320, height: 640 }] as const,
]) {
  for (const scheme of schemes) {
    test.describe(`${name}, ${scheme}`, () => {
      test.use({ viewport, colorScheme: scheme });

      test('the list, the detail and the sections fit', async ({ page }, info) => {
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'share', {
            configurable: true,
            value: () => Promise.resolve(),
          }),
        );
        const many = Array.from({ length: 120 }, (_, i) =>
          notification(`n${i}`, 100 + i * 60, { read: i > 115 }),
        );
        await installed(page, {
          state: { ...canvas, approvals: [{ id: 'a1', pass: {} } as never] },
          notifications: [
            { ...aws, body: 'Open this to sign in.' },
            notification('b', 20, { title: 'Backup failed', priority: 'high', body: 'exited 1' }),
            long,
            ...many,
          ],
        });
        await page.goto('/notifications');
        await expect(rows(page)).toHaveCount(123);
        await fits(page, ['Mark all read', 'Enable notifications']);
        await page.screenshot({ path: info.outputPath('list.png') });

        const tabs = page.getByRole('navigation', { name: 'Sections' });
        if (viewport.width < 1024) {
          const links = tabs.getByRole('link');
          await expect(links).toHaveCount(5);
          await expect(tabs.getByRole('link', { name: /^Alerts/ })).toHaveAccessibleName(
            'Alerts 99+ unread',
          );
          // Each word whole and inside its own fifth of the bar, and no badge over a neighbour.
          const boxes = await links.evaluateAll((all) =>
            all.map((a) => {
              const range = document.createRange();
              const word = [...a.childNodes].find(
                (n) => n.nodeType === 3 && n.textContent!.trim(),
              )!;
              range.selectNodeContents(word);
              const own = a.getBoundingClientRect();
              const text = range.getBoundingClientRect();
              const badge = a.querySelector('.badge')?.getBoundingClientRect();
              return {
                width: own.width,
                height: own.height,
                inside: text.left >= own.left && text.right <= own.right,
                lines: range.getClientRects().length,
                badge: !badge || (badge.left >= own.left && badge.right <= own.right),
              };
            }),
          );
          for (const box of boxes) {
            expect(box).toMatchObject({ inside: true, lines: 1, badge: true });
            expect(box.width).toBeCloseTo(boxes[0].width, 0);
            expect(box.height).toBeGreaterThanOrEqual(44);
          }
        } else {
          await expect(tabs).toBeHidden();
        }

        await page.goto('/notifications?open=aws');
        await expect(detail(page)).toBeVisible();
        await fits(page, ['Share', 'Copy link']);
        const box = (await page.getByRole('link', { name: 'Open in Safari' }).boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: info.outputPath('detail.png') });
        await page.goto('/notifications?open=long');
        await expect(detail(page)).toBeVisible();
        await fits(page, ['Share', 'Copy link']);
        await page.screenshot({ path: info.outputPath('long.png') });
      });
    });
  }
}

const banner = (page: Page, id?: string) =>
  page.locator(id ? `[data-banner="${id}"]` : '[data-banner]');
const saidOf = (api: Api) =>
  api.requests
    .filter((r) => r.path === '/api/v1/notifications/presence')
    .map((r) => (r.body as { visible: boolean }).visible);
const shownOf = (api: Api) =>
  api.requests
    .filter((r) => r.path.endsWith('/shown'))
    .map((r) => decodeURIComponent(r.path.split('/').at(-2)!));

/** One that has just come. */
const now = (id: string, extra: Parameters<typeof notification>[2] = {}) =>
  notification(id, 0, { delivered: 0, reason: 'pending', ...extra });
const high = { priority: 'high' } as const;

const pass = {
  id: 'r1',
  pass: {
    ID: 'r1',
    Requester: 'claude',
    Origin: 'mini',
    Remote: 5432,
    Reason: 'To read the database',
    Expires: new Date(Date.now() + 600_000).toISOString(),
  },
} as never;
// Made when it comes: one that is a minute old is too late for a banner.
const asks = () =>
  now('request:r1', {
    ...high,
    title: 'claude wants to open port 5432',
    app: undefined,
    source: { kind: 'nearhost', name: 'leto' },
    event: 'requests',
    approval: 'r1',
    link: '/approve/r1',
  });

const withChange = {
  ...canvas,
  projects: {
    ...canvas.projects,
    storefront: project('running', { Pending: requests.change }),
  },
};

/** The app open at path on a device that takes pushes. */
async function openAt(
  page: Page,
  path: string,
  opts: FakeApiOptions = {},
  browser: FakePushOptions = {},
) {
  const push = await fakePush(page, { ...browser, permission: 'granted' });
  const badge = await watchBadge(page);
  const api = await fakeApi(page, { state: canvas, push: {}, notifications: [], ...opts });
  // As turned on before.
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('/blank');
  await wantPushes(page);
  await page.goto(path);
  await expect.poll(() => saidOf(api)).toEqual([true]);
  let seq = api.state.seq;
  const come = (...all: ReturnType<typeof notification>[]) =>
    api.send(...all.map((n) => envelope(++seq, { kind: 'notification', notification: n })));
  return { push, api, badge, come, next: () => ++seq };
}

test.describe('while the app is open', () => {
  test('says so at once and every 30 seconds, and that it is hidden', async ({ page }) => {
    await page.clock.install();
    const { api } = await openAt(page, '/');
    await page.clock.fastForward(14_000);
    await api.heartbeat();
    await page.clock.fastForward(17_000);
    await expect.poll(() => saidOf(api)).toEqual([true, true]);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        get: () => 'hidden',
        configurable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => saidOf(api)).toEqual([true, true, false]);
  });

  test('says so again as it is reopened', async ({ page }) => {
    const { api } = await openAt(page, '/');
    await reopen(page);
    await expect.poll(() => saidOf(api)).toEqual([true, false, true]);
  });

  test('says nothing on a device that isn’t subscribed, and shows only the list', async ({
    page,
  }) => {
    await fakePush(page);
    const api = await fakeApi(page, { state: canvas, push: {}, notifications: [] });
    await page.goto('/notifications');
    await expect(page.getByText('No notifications yet.')).toBeVisible();
    await api.send(envelope(2, { kind: 'notification', notification: now('a') }));
    await expect(rows(page)).toHaveCount(1);
    await reopen(page);
    await settled(page);
    await expect(banner(page)).toHaveCount(0);
    expect([...saidOf(api), ...shownOf(api)]).toEqual([]);
  });

  test('shows one that comes, tells the core, and takes no focus', async ({ page }) => {
    const { api, come } = await openAt(page, '/', { notifications: [notification('old', 0)] });
    await page.getByRole('link', { name: 'Nearhost', exact: true }).focus();
    await come(now('a', { body: '\n  exited 1\nand more', title: 'Backup <b>failed</b>' }));
    await expect(banner(page)).toHaveCount(1);
    await expect(banner(page, 'a')).toContainText('Backup <b>failed</b>');
    await expect(banner(page, 'a').locator('.line')).toHaveText('exited 1');
    await expect(banner(page, 'a')).toContainText('backup on mini');
    await expect(page.getByRole('status').filter({ has: banner(page, 'a') })).toHaveCount(1);
    await expect.poll(() => shownOf(api)).toEqual(['a']);
    await expect(page.getByRole('link', { name: 'Nearhost', exact: true })).toBeFocused();
    // Its outcome, and one the list had.
    await page.getByRole('button', { name: /^Close Backup/ }).click();
    await expect(banner(page)).toHaveCount(0);
    await come(now('a', { delivered: 1, reason: undefined }), notification('old', 0));
    await settled(page);
    await expect(banner(page)).toHaveCount(0);
    expect(shownOf(api)).toEqual(['a']);
    expect(marked(api)).toEqual([]);
  });

  test('keeps a high one, and a normal one for 8 seconds or while it is held', async ({ page }) => {
    await page.clock.install();
    const { api, come } = await openAt(page, '/');
    await come(now('n'), now('h', high));
    await expect.poll(() => shownOf(api)).toHaveLength(2);
    await page.clock.runFor(5_000);
    await page.getByRole('button', { name: 'Close Title n' }).focus();
    await page.clock.runFor(9_000);
    await expect(banner(page)).toHaveCount(2);
    await page.getByRole('link', { name: 'Nearhost', exact: true }).focus();
    await banner(page, 'n').hover();
    await page.clock.runFor(9_000);
    await expect(banner(page)).toHaveCount(2);
    await page.mouse.move(5, 700);
    await page.clock.runFor(3_500);
    await expect(banner(page, 'n')).toHaveCount(0);
    await expect(banner(page, 'h')).toBeVisible();
  });

  test('shows none that is low or muted', async ({ page }) => {
    const { api, come } = await openAt(page, '/notifications', {
      push: {
        settings: {
          off: ['problems'],
          muted: [{ source: { kind: 'machine', name: 'mini' }, app: 'noisy' }],
        },
      },
    });
    await come(
      now('low', { priority: 'low' }),
      now('noisy', { app: 'noisy' }),
      now('off', { event: 'problems', source: { kind: 'nearhost', name: 'leto' } }),
    );
    await expect(rows(page)).toHaveCount(3);
    await settled(page);
    await expect(banner(page)).toHaveCount(0);
    expect(shownOf(api)).toEqual([]);
  });

  test('gives the focus back when it is closed from the keyboard', async ({ page }) => {
    const { come } = await openAt(page, '/');
    const home = page.getByRole('link', { name: 'Nearhost', exact: true });
    await come(now('a', high), now('b', high));
    await expect(banner(page)).toHaveCount(2);
    await home.focus();
    await page.getByRole('button', { name: 'Close Title a' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Close Title b' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(banner(page)).toHaveCount(0);
    await expect(home).toBeFocused();
  });

  test('opens what a tap on the pushed one would, and marks it read', async ({ page }) => {
    const { api, come } = await openAt(page, '/', {}, { browser: 'ios-app' });
    await come(
      now('aws', { ...high, link: signIn }),
      now('app', { ...high, link: '/documents' }),
      now('text', { ...high, body: 'All of it' }),
    );
    const open = (id: string) => page.getByRole('link', { name: `Open Title ${id}` });
    await expect(open('aws')).toHaveAttribute('href', inSafari);
    await expect(open('aws')).not.toHaveAttribute('target');
    await expect(banner(page, 'aws')).toContainText('device.sso.example.com');
    await open('app').click();
    await expect(page).toHaveURL(/\/files$/);
    await expect.poll(() => marked(api)).toEqual([{ ids: ['app'] }]);
    await open('text').click();
    await expect(page).toHaveURL(/\/notifications\?open=text&core=core-1$/);
    await expect(detail(page)).toContainText('All of it');
    await expect(banner(page)).toHaveCount(1);
  });

  test('leaves for Safari from Open, and marks it read', async ({ page, browserName }) => {
    const { api, come } = await openAt(page, '/', {}, { browser: 'ios-app' });
    // The browser itself follows the link, though the click takes it away; it can't open Safari here.
    const left: string[] = [];
    page.on('request', (r) => {
      if (r.isNavigationRequest()) left.push(r.url());
    });
    await page.route(signIn, (r) => r.fulfill({ contentType: 'text/html', body: '' }));
    await come(now('aws', { ...high, link: signIn }));
    const open = page.getByRole('link', { name: 'Open Title aws' });
    await expect(open).toHaveAttribute('href', inSafari);
    // WebKit doesn't tell of a scheme it can't open: there the link goes to the address as it is.
    const to = browserName === 'webkit' ? signIn : inSafari;
    await open.evaluate((a, href) => a.setAttribute('href', href), to);
    await open.click();
    await expect.poll(() => left).toEqual([to]);
    await expect.poll(() => marked(api)).toEqual([{ ids: ['aws'] }]);
  });

  test('opens a link outside the app in a new tab where that leaves it', async ({ page }) => {
    const { come } = await openAt(page, '/');
    await come(now('aws', { link: signIn }));
    const open = page.getByRole('link', { name: 'Open Title aws' });
    await expect(open).toHaveAttribute('href', signIn);
    await expect(open).toHaveAttribute('target', '_blank');
  });

  for (const path of ['/approve/r1', '/waiting']) {
    test(`shows no banner for a request on the screen, at ${path}`, async ({ page }) => {
      const { api, come } = await openAt(page, path, { state: { ...canvas, approvals: [pass] } });
      await come(asks());
      await expect.poll(() => shownOf(api)).toEqual(['request:r1']);
      await expect(banner(page)).toHaveCount(0);
    });
  }

  test('shows one for a request whose row is out of view in a long list', async ({ page }) => {
    const all = Array.from({ length: 14 }, (_, i) => ({
      id: `r${i + 1}`,
      pass: { ...(pass as { pass: object }).pass, ID: `r${i + 1}` },
    })) as never[];
    const { api, come } = await openAt(page, '/waiting', { state: { ...canvas, approvals: all } });
    const about = (id: string) => ({
      ...asks(),
      id: `request:${id}`,
      approval: id,
      link: `/approve/${id}`,
    });
    await expect(page.locator('main a[href="/approve/r14"]')).not.toBeInViewport();
    await come(about('r14'));
    await expect(banner(page, 'request:r14')).toBeVisible();
    await expect.poll(() => shownOf(api)).toEqual(['request:r14']);
    await come(about('r1'));
    await expect.poll(() => shownOf(api)).toEqual(['request:r14', 'request:r1']);
    await expect(banner(page)).toHaveCount(1);
  });

  test('closed with the mouse, leaves the next one its time', async ({ page }) => {
    await page.clock.install();
    const { api, come } = await openAt(page, '/');
    await come(now('a', high), now('b'));
    await expect.poll(() => shownOf(api)).toHaveLength(2);
    await page.getByRole('button', { name: 'Close Title a' }).click();
    await expect(banner(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Close Title b' })).not.toBeFocused();
    await page.mouse.move(5, 700);
    await page.clock.runFor(9_000);
    await expect(banner(page)).toHaveCount(0);
  });

  test('shows as many as fit below the bars above the page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    const { api, come } = await openAt(page, '/');
    // Stands in for the bars that say a new version is ready, or that notifications stopped.
    await page.addStyleTag({
      content: '[data-shell] > header { margin-bottom: 260px } main { min-height: 2000px }',
    });
    await come(now('a', high));
    await expect.poll(() => shownOf(api)).toEqual(['a']);
    await come(now('b', high), now('c', high));
    await settled(page);
    await expect(banner(page)).toHaveCount(1);
    expect(shownOf(api)).toEqual(['a']);
    // The app measures again on the scroll event, which comes after scrollTo has returned: one that
    // comes before it has no place, and is left to the push.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          addEventListener('scroll', () => resolve(), { once: true });
          scrollTo(0, 400);
        }),
    );
    await come(now('d', high));
    await expect(banner(page)).toHaveCount(2);
  });

  for (const path of ['/approve/r1', '/change/storefront', '/add/project']) {
    test(`has none where something is decided, at ${path}`, async ({ page }) => {
      await page.clock.install();
      const { api, come } = await openAt(page, '/', {
        state: { ...withChange, approvals: [pass] },
      });
      await come(now('h', high), now('n'));
      await expect.poll(() => shownOf(api)).toEqual(['h', 'n']);
      // From a page scrolled down, with the focus in a banner.
      await page.getByRole('button', { name: 'Close Title h' }).focus();
      await page.evaluate((to) => {
        document.querySelector<HTMLElement>(`main a[href="${to}"]`)!.click();
      }, path);
      await expect(page.locator('[data-answers], [data-setup-page]')).toBeVisible();
      await expect(page.locator('[data-banner]')).toHaveCount(0);
      await come(now('during', high));
      await page.clock.runFor(12_000);
      await expect(page.locator('[data-banner]')).toHaveCount(0);
      expect(shownOf(api)).toEqual(['h', 'n']);
      await page.getByRole('link', { name: 'Nearhost', exact: true }).click();
      await expect(banner(page)).toHaveCount(2);
      await page.mouse.move(5, 700);
      await page.clock.runFor(9_000);
      await expect(banner(page)).toHaveCount(1);
      await expect(banner(page, 'h')).toBeVisible();
      expect(shownOf(api)).toEqual(['h', 'n']);
    });
  }

  test('leaves a request to the push while its page is scrolled away from it', async ({ page }) => {
    const { api, badge, come } = await openAt(page, '/approve/r1', {
      state: { ...canvas, approvals: [pass] },
    });
    await page.addStyleTag({ content: 'main { padding-bottom: 2000px !important }' });
    await page.evaluate(() => scrollTo(0, 700));
    await expect(page.locator('#request-title')).not.toBeInViewport();
    await come(asks());
    await expect.poll(async () => (await badge()).at(-1)).toBe(1);
    // The app looks for the title in the frame after it has come: scrolled back to before that, it
    // would find it.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    await page.evaluate(() => scrollTo(0, 0));
    await come({ ...asks(), id: 'request:again' });
    await expect.poll(() => shownOf(api)).toEqual(['request:again']);
    await expect(page.locator('[data-banner]')).toHaveCount(0);
  });

  test('counts a proposal as shown on the form it is open in', async ({ page }) => {
    const { api, come } = await openAt(page, '/add/project?proposal=a1', {
      state: { ...canvas, approvals: [requests.proposal('a1')] },
    });
    await expect(page.locator('[data-proposal-banner]')).toBeInViewport();
    await come({ ...asks(), id: 'request:a1', approval: 'a1', link: '/approve/a1' });
    await expect.poll(() => shownOf(api)).toEqual(['request:a1']);
    await expect(page.locator('[data-banner]')).toHaveCount(0);
  });

  test('tells of none that is out of sight with the keyboard up', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { api, come } = await openAt(page, '/');
    // A phone's keyboard takes from what is in sight, and may move it, but not from the page.
    const sight = (offsetTop: number, height: number, offsetLeft = 0, width = 390) =>
      page.evaluate(
        (now) => {
          const it = Object.assign(new EventTarget(), now);
          Object.defineProperty(window, 'visualViewport', { value: it, configurable: true });
        },
        { offsetTop, height, offsetLeft, width },
      );
    await sight(200, 440);
    await come(now('a', high));
    await expect(page.locator('[data-banner]')).toHaveCount(1);
    await expect(banner(page, 'a')).toBeHidden();
    await expect(page.locator('[data-banner]')).toHaveCount(0);
    expect(shownOf(api)).toEqual([]);
    // Nor of one beside what is in sight, the page being zoomed in on.
    await sight(0, 844, 195, 195);
    await come(now('c', high));
    await expect(page.locator('[data-banner]')).toHaveCount(1);
    await expect(banner(page, 'c')).toBeHidden();
    await expect(page.locator('[data-banner]')).toHaveCount(0);
    expect(shownOf(api)).toEqual([]);
    await sight(0, 440);
    await come(now('b', high));
    await expect(banner(page, 'b')).toBeVisible();
    await expect.poll(() => shownOf(api)).toEqual(['b']);
    // It opens under one that is up.
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { offsetTop: 300, height: 440 });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    });
    await expect(banner(page, 'b')).toBeHidden();
  });

  test('says where Open leads on a phone on its side, however long the sender’s name', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const { come } = await openAt(page, '/');
    const from = { kind: 'machine', name: `mini-${'x'.repeat(60)}` } as const;
    await come(now('aws', { ...high, source: from, link: signIn }));
    const host = banner(page, 'aws').getByText('device.sso.example.com');
    await expect(host).toBeVisible();
    const whole = await banner(page, 'aws')
      .locator('.host')
      .evaluate((e) => {
        const text = e.firstElementChild!.getBoundingClientRect();
        return text.width <= e.getBoundingClientRect().width;
      });
    expect(whole).toBe(true);
    const box = (await host.boundingBox())!;
    const open = (await page.getByRole('link', { name: 'Open Title aws' }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(open.x);
  });

  test('takes a request’s banner away as its page opens, or as it is answered', async ({
    page,
  }) => {
    const { api, come, next } = await openAt(page, '/', {
      state: { ...canvas, approvals: [pass] },
    });
    await come(asks());
    await expect(banner(page)).toHaveCount(1);
    await page.locator('main a[href="/approve/r1"]').click();
    await expect(page).toHaveURL(/\/approve\/r1$/);
    await expect(banner(page)).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await come({ ...asks(), id: 'request:again' });
    await expect(banner(page)).toHaveCount(1);
    api.state.approvals = [];
    await api.send(envelope(next(), { kind: 'ended', id: 'r1' }));
    await expect(banner(page)).toHaveCount(0);
  });

  test('has the badge follow the unread ones, and none once signed out', async ({ page }) => {
    const { api, badge, come } = await openAt(page, '/', {
      state: { ...canvas, unread: 1 },
      notifications: [notification('old', 5)],
    });
    await expect.poll(badge).toEqual([1]);
    await come(now('a', high));
    await expect.poll(badge).toEqual([1, 2]);
    await page.goto('/notifications');
    await page.getByRole('button', { name: 'Mark all read' }).click();
    await expect.poll(async () => (await badge()).at(-1)).toBe(0);
    api.notifications = [now('b')];
    await page.reload();
    await expect.poll(async () => (await badge()).at(-1)).toBe(1);
    api.signedOut = true;
    await api.drop();
    await expect(page.locator('[data-connection="signed-out"]')).toBeVisible();
    await expect.poll(async () => (await badge()).at(-1)).toBe(0);
  });

  test('closes the delivered ones that are answered or read', async ({ page }) => {
    const { push, api, next } = await openAt(page, '/', {
      state: { ...canvas, approvals: [pass] },
      notifications: [notification('a', 5), notification('b', 6)],
    });
    await push.deliver({ id: 'gone', approval: 'r0' }, { id: 'request:r1', approval: 'r1' });
    await reopen(page);
    await expect.poll(() => push.delivered()).toEqual(['request:r1']);
    await push.deliver({ id: 'request:r1', approval: 'r1' }, { id: 'a' }, { id: 'b' });
    await api.send(envelope(next(), { kind: 'read', ids: ['a'] }));
    await expect.poll(() => push.delivered()).toEqual(['request:r1', 'b']);
    api.state.approvals = [];
    await api.send(envelope(next(), { kind: 'ended', id: 'r1' }));
    await expect.poll(() => push.delivered()).toEqual(['b']);
  });

  test('closes a delivered one that is read and no longer in the list', async ({ page }) => {
    const { push, api, next } = await openAt(page, '/');
    await push.deliver({ id: 'gone' });
    await api.send(envelope(next(), { kind: 'read', ids: ['gone'] }));
    await expect.poll(() => push.delivered()).toEqual([]);
  });
});

const wordy = (id: string) =>
  now(id, {
    ...high,
    title: `Sign in to AWS for the nightly backup of every project ${'W'.repeat(120)}`,
    body: 'x'.repeat(300),
    link: `https://${'h'.repeat(60)}.example.com/`,
  });

for (const [name, viewport] of [
  ...sizes.map((s) => [s.name, s.viewport] as const),
  ['a 320 px screen', { width: 320, height: 640 }] as const,
  ['a phone on its side', { width: 844, height: 390 }] as const,
]) {
  for (const scheme of schemes) {
    test.describe(`banners, ${name}, ${scheme}`, () => {
      test.use({ viewport, colorScheme: scheme });

      /** The banners are whole on the screen, over neither the header nor the sections. */
      async function clear(page: Page) {
        const own = (await page.locator('[role="status"]', { has: banner(page) }).boundingBox())!;
        const header = (await page.locator('[data-shell] > header').boundingBox())!;
        const sections = page.getByRole('navigation', { name: 'Sections' });
        const tabs = viewport.width < 1024 ? (await sections.boundingBox())! : undefined;
        expect(own.y).toBeGreaterThanOrEqual(header.y + header.height);
        expect(own.y + own.height).toBeLessThanOrEqual(tabs?.y ?? viewport.height);
        expect(own.x).toBeGreaterThanOrEqual(0);
        expect(own.x + own.width).toBeLessThanOrEqual(viewport.width);
        for (const what of await banner(page).locator('a, button').all()) {
          const box = (await what.boundingBox())!;
          expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
          expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
        }
        return own;
      }

      test('they fit, and stay below the header', async ({ page }, info) => {
        const { come } = await openAt(page, '/');
        await come(
          now('aws', { ...high, title: 'Sign in to AWS', body: 'For the backup', link: signIn }),
        );
        await expect(banner(page)).toHaveCount(1);
        await clear(page);
        await page.waitForTimeout(250);
        await page.screenshot({ path: info.outputPath('one.png') });
        await come(wordy('long'), now('n', { title: 'Backup is done' }));
        await expect(banner(page)).toHaveCount(viewport.height < 400 ? 1 : 3);
        await clear(page);
        await page.waitForTimeout(250);
        await page.screenshot({ path: info.outputPath('three.png') });
        await page.evaluate(() => scrollTo(0, 400));
        await clear(page);
      });
    });
  }
}

test('a banner comes without moving where motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { come } = await openAt(page, '/');
  await come(now('a'));
  await expect(banner(page, 'a')).toHaveCSS('animation-name', 'none');
});

const toggle = (page: Page, name: string | RegExp) => page.getByRole('switch', { name });
const device = 'Notifications on this device';
const options = (page: Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^Options for ${title}`) });
const said = (page: Page) => page.locator('[data-done]');
const settingsSent = (api: Api) =>
  api.push.sent.filter((r) => r.path === '/api/v1/push/settings').map((r) => r.body);
const refusal = { status: 500, body: { error: 'x', title: 'The disk is full', status: 500 } };
const settingsPage = '/notifications?settings';
const miniMuted = { source: { kind: 'machine', name: 'mini' }, app: 'backup' } as const;

test.describe('the settings', () => {
  test('are a view of their own, a tap from the list', async ({ page }) => {
    await openAt(page, '/notifications', { notifications: [notification('a', 1)] });
    await page.getByRole('link', { name: 'Notification settings' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Notification settings');
    await expect(rows(page)).toHaveCount(0);
    await page.getByRole('link', { name: 'All notifications' }).click();
    await expect(rows(page)).toHaveCount(1);
  });

  test('turn them on in the tap, and off', async ({ page }) => {
    const { push, api } = await start(page, {}, { notifications: [] });
    await page.goto(settingsPage);
    await expect(toggle(page, device)).not.toBeChecked();
    // Nothing to choose among while nothing is pushed.
    await expect(page.getByRole('switch')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Send a test' })).toHaveCount(0);
    await toggle(page, device).click();
    await expect(toggle(page, device)).toBeChecked();
    await expect(page.getByRole('switch')).toHaveCount(6);
    expect(await push.asked()).toBe(1);
    await toggle(page, device).click();
    await expect(page.getByRole('switch')).toHaveCount(1);
    await expect(toggle(page, device)).not.toBeChecked();
    expect(api.push.sent.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(await push.endpoint()).toBeNull();
  });

  test('turn off what has stopped, and the bar goes', async ({ page }) => {
    const { push } = await turnedOn(page, { notifications: [] });
    await push.permit('denied');
    await page.goto(settingsPage);
    await expect(stopped(page)).toBeVisible();
    await expect(toggle(page, device)).toBeChecked();
    await toggle(page, device).click();
    await expect(stopped(page)).toHaveCount(0);
    await expect(toggle(page, device)).not.toBeChecked();
    await page.reload();
    await expect(page.getByText(blocked)).toBeVisible();
    await expect(toggle(page, device)).not.toBeChecked();
    await expect(stopped(page)).toHaveCount(0);
  });

  test('turn off what the core missed, though they are blocked', async ({ page }) => {
    const { push, api } = await start(page, { permission: 'granted' }, { notifications: [] });
    api.on('PUT /api/v1/push/subscription', () => refusal);
    await page.goto(settingsPage);
    await toggle(page, device).click();
    await expect(page.getByText("Couldn't turn on notifications: The disk is full")).toBeVisible();
    await push.permit('denied');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(blocked)).toBeVisible();
    await expect(toggle(page, device)).toBeChecked();
    await toggle(page, device).click();
    await expect(toggle(page, device)).not.toBeChecked();
    await page.reload();
    await expect(page.getByText(blocked)).toBeVisible();
    await expect(stopped(page)).toHaveCount(0);
  });

  test('say why a launch failed, and try again', async ({ page }) => {
    const { api } = await start(page, {}, { notifications: [] });
    let full = true;
    api.on('GET /api/v1/push', () => (full ? refusal : { body: api.push.info }));
    await page.goto(settingsPage);
    await expect(page.getByText("Couldn't check notifications: The disk is full")).toBeVisible();
    await expect(page.getByRole('switch')).toHaveCount(0);
    full = false;
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    api.on('GET /api/v1/push', async () => {
      await held;
      return { body: api.push.info };
    });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('status').getByText('Trying again…')).toBeVisible();
    answer();
    await expect(toggle(page, device)).toBeVisible();
    await expect(page.getByText('The disk is full')).toHaveCount(0);
  });

  test('say why a renewal was refused, and try again', async ({ page }) => {
    const { push, api } = await turnedOn(page, { notifications: [] });
    let full = true;
    api.on('PUT /api/v1/push/subscription', () => (full ? refusal : { status: 204 }));
    await push.lose();
    await page.goto(settingsPage);
    await expect(page.getByText("Couldn't check notifications: The disk is full")).toBeVisible();
    await expect(toggle(page, device)).toBeChecked();
    full = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Send a test' })).toBeVisible();
    await expect(page.getByText('The disk is full')).toHaveCount(0);
  });

  test('have a switch for each of Nearhost’s events, each saved with all the rest', async ({
    page,
  }) => {
    const muted = [{ ...miniMuted, until: 5 }];
    const { api } = await openAt(page, settingsPage, {
      push: {
        events: ['requests', 'opened', 'projects', 'problems', 'devices', 'tides'],
        settings: { off: ['projects'], muted, quiet: 1 },
      } as unknown as FakeApiOptions['push'],
    });
    await expect(page.getByRole('switch')).toHaveText([
      device,
      'Requests waiting for you',
      'Documents, media and ports opened without asking',
      'New projects',
      'Projects, servers and linked machines with problems',
      'New devices and linked machines',
      'tides',
    ]);
    await expect(toggle(page, 'New projects')).not.toBeChecked();
    await toggle(page, 'New devices').click();
    await expect(toggle(page, 'New devices')).not.toBeChecked();
    await toggle(page, 'New projects').click();
    await expect
      .poll(() => settingsSent(api))
      .toEqual([
        { off: ['projects', 'devices'], muted, quiet: 1 },
        { off: ['devices'], muted, quiet: 1 },
      ]);
    await page.reload();
    await expect(toggle(page, 'New devices')).not.toBeChecked();
    await expect(toggle(page, 'New projects')).toBeChecked();
  });

  test('put a switch back when it can’t be saved, and say why, and no other', async ({ page }) => {
    const { api } = await openAt(page, settingsPage);
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    let first = true;
    api.on('PUT /api/v1/push/settings', async () => {
      if (!first) return { status: 204 };
      first = false;
      await held;
      return refusal;
    });
    await toggle(page, 'New projects').click();
    await toggle(page, 'New devices').click();
    await expect(toggle(page, 'New projects')).not.toBeChecked();
    await expect(toggle(page, 'New devices')).not.toBeChecked();
    answer();
    await expect(page.getByText("Couldn't save it: The disk is full")).toBeVisible();
    await expect(toggle(page, 'New projects')).toBeChecked();
    await expect(toggle(page, 'New devices')).not.toBeChecked();
    await expect.poll(() => settingsSent(api).at(-1)).toEqual({ off: ['devices'], muted: [] });
    // Said until the next try of the same one.
    await toggle(page, 'New projects').click();
    await expect(page.getByText('The disk is full')).toHaveCount(0);
  });

  test('list who is muted, and unmute one', async ({ page }) => {
    const { api } = await openAt(page, settingsPage, {
      push: {
        settings: {
          off: [],
          muted: [
            miniMuted,
            { source: { kind: 'machine', name: 'mini' }, all: true },
            { source: { kind: 'token', name: 'mini' }, all: true },
          ],
        },
      },
    });
    const muted = page.locator('[data-muted] li .who');
    await expect(muted).toHaveText([
      /backup on mini\s*A machine/,
      /Everything from mini\s*A machine/,
      /Everything from mini\s*A token/,
    ]);
    await page
      .getByRole('button', { name: 'Unmute everything from mini, a token', exact: true })
      .click();
    await expect(muted).toHaveCount(2);
    await expect(page.getByRole('heading', { name: 'Muted' })).toBeFocused();
    await expect
      .poll(() => settingsSent(api))
      .toEqual([
        { off: [], muted: [miniMuted, { source: { kind: 'machine', name: 'mini' }, all: true }] },
      ]);
    api.on('PUT /api/v1/push/settings', () => refusal);
    await page.getByRole('button', { name: 'Unmute backup on mini' }).click();
    await expect(page.getByText("Couldn't save it: The disk is full")).toBeVisible();
    await expect(muted).toHaveCount(2);
  });

  test('send a test, and say what became of it', async ({ page }) => {
    const { api } = await openAt(page, settingsPage);
    const send = page.getByRole('button', { name: 'Send a test' });
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    api.on('POST /api/v1/push/test', async () => {
      await held;
      return { body: api.push.test };
    });
    await send.click();
    const sending = page.getByRole('button', { name: 'Sending…' });
    await expect(sending).toHaveAttribute('aria-disabled', 'true');
    await sending.click({ force: true });
    answer();
    await expect(page.getByText('Sent. It should arrive in a few seconds.')).toBeVisible();
    expect(api.push.sent.filter((r) => r.path === '/api/v1/push/test')).toHaveLength(1);
    // It is a push alone, never one of the app's own banners.
    await expect(banner(page)).toHaveCount(0);
    api.push.test = { id: 't', duplicate: false, delivered: 0, reason: 'push-failed' };
    api.devices[0].push = {
      subscribed: true,
      confirmed: new Date().toISOString(),
      last_push: '0001-01-01T00:00:00Z',
      last_error: 'the push service said 403',
    };
    await send.click();
    await expect(
      page.getByText("It couldn't be delivered: the push service said 403"),
    ).toBeVisible();
    await expect(page.getByText('Sent. It should')).toHaveCount(0);
  });

  test('forget what came of a test once they are off', async ({ page }) => {
    await openAt(page, settingsPage);
    await page.getByRole('button', { name: 'Send a test' }).click();
    await expect(page.getByText('Sent. It should')).toBeVisible();
    await toggle(page, device).click();
    await expect(toggle(page, device)).not.toBeChecked();
    await toggle(page, device).click();
    await expect(page.getByRole('button', { name: 'Send a test' })).toBeVisible();
    await expect(page.getByText('Sent. It should')).toHaveCount(0);
  });

  test('say what this device’s switch is doing', async ({ page }) => {
    const { api } = await start(page, {}, { notifications: [] });
    let answer!: () => void;
    const hold = () => {
      const held = new Promise<void>((r) => (answer = r));
      return async () => {
        await held;
        return { status: 204 };
      };
    };
    api.on('PUT /api/v1/push/subscription', hold());
    api.on('DELETE /api/v1/push/subscription', () => ({ status: 204 }));
    await page.goto(settingsPage);
    await toggle(page, device).click();
    await expect(page.getByText('Turning on…')).toBeVisible();
    answer();
    await expect(toggle(page, device)).toBeChecked();
    await expect(page.getByText('Turning on…')).toHaveCount(0);
    api.on('DELETE /api/v1/push/subscription', hold());
    await toggle(page, device).click();
    await expect(page.getByText('Turning off…')).toBeVisible();
    answer();
    await expect(page.getByText('Turning off…')).toHaveCount(0);
    await expect(toggle(page, device)).not.toBeChecked();
  });

  test('keep what the core took though its answer was lost', async ({ page }) => {
    const { api } = await openAt(page, settingsPage);
    await page.route('**/api/v1/push/settings', async (route) => {
      api.push.info!.settings = route.request().postDataJSON() as never;
      await route.abort('connectionreset');
    });
    await toggle(page, 'New devices').click();
    await expect
      .poll(() => api.requests.filter((r) => r.path === '/api/v1/push').length)
      .toBeGreaterThan(1);
    await settled(page);
    await expect(toggle(page, 'New devices')).not.toBeChecked();
    await expect(page.getByText(/Couldn't save it|Can't tell/)).toHaveCount(0);
  });

  test('wait for the connection, and say so', async ({ page }) => {
    const { api } = await openAt(page, settingsPage);
    api.on('GET /api/v1/state', () => ({ status: 503, body: { title: 'x', status: 503 } }));
    await api.drop();
    const row = toggle(page, 'New devices');
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await expect(row).toHaveAttribute('aria-describedby', 'connection-reason');
    await expect(page.locator('#connection-reason')).toContainText('changing these');
    await row.click({ force: true });
    await expect(row).toBeChecked();
    expect(settingsSent(api)).toEqual([]);
  });

  test('say once why there is nothing to set', async ({ page }) => {
    const { api } = await installed(page);
    api.push.info!.available = false;
    await page.goto(settingsPage);
    await expect(page.getByText("leto doesn't serve the network")).toHaveCount(1);
    await expect(page.getByRole('switch')).toHaveCount(0);
    await page.getByRole('link', { name: 'All notifications' }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Notification settings' })).toHaveCount(0);
    api.push.refuse = { status: 409, body: { error: 'x', title: 'x', status: 409 } };
    await page.goto(settingsPage);
    await expect(page.getByText('Only a paired device can be notified')).toHaveCount(1);
    api.push.refuse = undefined;
    api.push.info = undefined;
    api.notifications = undefined;
    await page.goto(settingsPage);
    await expect(page.getByText(/leto runs a version of Nearhost that is too old/)).toHaveCount(1);
  });
});

test.describe('a row’s menu', () => {
  test('mutes who sent it, and unmutes it', async ({ page }) => {
    const { api } = await openAt(page, '/notifications', {
      notifications: [notification('a', 1), notification('b', 2, { app: 'sync' })],
    });
    await options(page, 'Title a').click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(page.getByRole('menuitem')).toHaveText([
      'Mute backup on mini',
      'Mute everything from mini',
    ]);
    await page.getByRole('menuitem', { name: 'Mute backup on mini' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(rows(page).first()).toContainText('Muted');
    await expect(rows(page).last()).not.toContainText('Muted');
    await expect(said(page)).toContainText('Muted on this device: backup on mini.');
    await expect.poll(() => settingsSent(api)).toEqual([{ off: [], muted: [miniMuted] }]);
    await options(page, 'Title a').click();
    await page.getByRole('menuitem', { name: 'Unmute backup on mini' }).click();
    await expect(rows(page).first()).not.toContainText('Muted');
    await options(page, 'Title b').click();
    await page.getByRole('menuitem', { name: 'Mute everything from mini' }).click();
    await expect(rows(page).getByText('Muted')).toHaveCount(2);
    await expect
      .poll(() => settingsSent(api).at(-1))
      .toEqual({ off: [], muted: [{ source: { kind: 'machine', name: 'mini' }, all: true }] });
  });

  test('has the switch alone for one of Nearhost’s events', async ({ page }) => {
    const { api } = await openAt(page, '/notifications', {
      notifications: [
        notification('a', 1, {
          app: undefined,
          source: { kind: 'nearhost', name: 'leto' },
          event: 'projects',
        }),
      ],
    });
    await options(page, 'Title a').click();
    const menu = page.getByRole('menu', { name: 'Notify this device about' });
    await expect(menu).toBeVisible();
    await expect(page.getByText('Notify this device about')).toBeVisible();
    const item = menu.getByRole('menuitemcheckbox', { name: 'New projects' });
    await expect(item).toBeChecked();
    await expect(page.getByRole('menuitem')).toHaveCount(0);
    await item.click();
    await expect.poll(() => settingsSent(api)).toEqual([{ off: ['projects'], muted: [] }]);
    await expect(said(page)).toContainText('This device no longer hears about new projects.');
    await expect(rows(page)).toContainText('Off');
    await expect(rows(page)).not.toContainText('Muted');
    // By keyboard the focus stays with the answer.
    await page.getByRole('button', { name: 'Undo' }).focus();
    await page.keyboard.press('Enter');
    await expect(said(page)).toHaveText('Undone.');
    await expect(said(page)).toBeFocused();
    await expect(rows(page)).not.toContainText('Off');
    await expect.poll(() => settingsSent(api).at(-1)).toEqual({ off: [], muted: [] });
  });

  test('says nothing was done when it wasn’t, and why an undo failed', async ({ page }) => {
    const { api } = await openAt(page, '/notifications', { notifications: [notification('a', 1)] });
    await options(page, 'Title a').click();
    await page.getByRole('menuitem', { name: 'Mute everything from mini' }).click();
    await expect(said(page)).toContainText('Muted on this device: everything from mini.');
    api.on('PUT /api/v1/push/settings', () => refusal);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(said(page)).toContainText("Couldn't save it: The disk is full");
    await expect(rows(page)).toContainText('Muted');
  });

  test('says nothing of a change that a browser no longer paired couldn’t make', async ({
    page,
  }) => {
    const { api } = await openAt(page, '/notifications', { notifications: [notification('a', 1)] });
    const mute = async () => {
      await options(page, 'Title a').click();
      await page.getByRole('menuitem', { name: 'Mute everything from mini' }).click();
    };
    await mute();
    await expect(said(page)).toContainText('Muted on this device');
    const sent = settingsSent(api).length;
    const unpaired = { status: 409, body: { error: 'x', title: 'x', status: 409 } };
    api.on('PUT /api/v1/push/settings', () => unpaired);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Only a paired device can be notified')).toBeVisible();
    await expect(said(page)).toHaveText('');

    api.on('PUT /api/v1/push/settings', () => ({ status: 204 }));
    api.push.info!.settings = { off: [], muted: [] };
    await page.reload();
    await expect(options(page, 'Title a')).toBeVisible();
    api.on('PUT /api/v1/push/settings', () => unpaired);
    await mute();
    await expect(page.getByText('Only a paired device can be notified')).toBeVisible();
    await expect(said(page)).toHaveText('');
    expect(sent).toBe(1);
  });

  test('what it said goes as another opens, and Undone after its time', async ({ page }) => {
    await page.clock.install();
    await openAt(page, '/notifications', { notifications: [notification('a', 1)] });
    const mute = async () => {
      await options(page, 'Title a').click();
      await page.getByRole('menuitem').last().click();
      await expect(said(page)).toContainText('Muted on this device');
    };
    await mute();
    await options(page, 'Title a').click();
    await expect(said(page)).toHaveText('');
    await page.getByRole('menuitem').last().click();
    await mute();
    await page.getByRole('button', { name: 'Undo' }).focus();
    await page.clock.fastForward(11_000);
    await expect(said(page)).toContainText('Muted on this device');
    await page.keyboard.press('Enter');
    await expect(said(page)).toHaveText('Undone.');
    await expect(said(page)).toBeFocused();
    await page.clock.fastForward(11_000);
    await expect(said(page)).toHaveText('');
  });

  test('works by keyboard, and gives the focus back', async ({ page }) => {
    await openAt(page, '/notifications', { notifications: [notification('a', 1)] });
    const button = options(page, 'Title a');
    await button.focus();
    await page.keyboard.press('Enter');
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(items).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(page).toHaveURL(/\/notifications$/);
  });

  test('closes at a tap elsewhere, and is in the detail too', async ({ page }) => {
    await openAt(page, '/notifications?open=a', { notifications: [notification('a', 1)] });
    await options(page, 'Title a').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await options(page, 'Title a').click();
    await page.getByRole('menuitem', { name: 'Mute backup on mini' }).click();
    await expect(detail(page)).toContainText('Muted');
  });

  test('says why it couldn’t be saved', async ({ page }) => {
    const { api } = await openAt(page, '/notifications', { notifications: [notification('a', 1)] });
    api.on('PUT /api/v1/push/settings', () => refusal);
    await options(page, 'Title a').click();
    await page.getByRole('menuitem', { name: 'Mute backup on mini' }).click();
    await expect(rows(page).getByRole('alert')).toHaveText("Couldn't save it: The disk is full");
    await expect(rows(page)).not.toContainText('Muted');
    await expect(said(page)).toBeEmpty();
  });

  test('is not there while this device isn’t notified', async ({ page }) => {
    await start(page, {}, { notifications: [notification('a', 1)] });
    await page.goto('/notifications');
    await expect(rows(page)).toHaveCount(1);
    await settled(page);
    await expect(options(page, 'Title a')).toHaveCount(0);
  });

  test('has a banner’s sender muted at once', async ({ page }) => {
    const { come } = await openAt(page, settingsPage, {
      notifications: [notification('a', 1)],
    });
    await page.getByRole('link', { name: 'All notifications' }).click();
    await options(page, 'Title a').click();
    await page.getByRole('menuitem', { name: 'Mute everything from mini' }).click();
    await come(now('b'));
    await expect(rows(page)).toHaveCount(2);
    await settled(page);
    await expect(banner(page)).toHaveCount(0);
  });
});

for (const size of [...sizes, { name: '320 px', viewport: { width: 320, height: 640 } }]) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('the settings and the menu fit', async ({ page }, info) => {
        const long = 'a-machine-with-quite-a-long-name-of-its-own';
        const { api } = await openAt(page, '/notifications', {
          notifications: Array.from({ length: 14 }, (_, i) =>
            notification(`n${i}`, i + 1, { source: { kind: 'machine', name: i ? 'mini' : long } }),
          ),
          push: {
            settings: {
              off: ['devices'],
              muted: [
                { source: { kind: 'machine', name: long }, app: 'backup' },
                { source: { kind: 'token', name: 'mini' }, all: true },
              ],
            },
          },
        });
        await expect(rows(page)).toHaveCount(14);
        for (const title of ['Title n0', 'Title n13']) {
          await options(page, title).click();
          const menu = (await page.getByRole('menu').boundingBox())!;
          expect(menu.x).toBeGreaterThanOrEqual(0);
          expect(menu.x + menu.width).toBeLessThanOrEqual(size.viewport.width);
          expect(menu.y).toBeGreaterThanOrEqual(0);
          expect(menu.y + menu.height).toBeLessThanOrEqual(size.viewport.height);
          for (const item of await page.getByRole('menuitem').all()) {
            expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          }
          await fits(page, [`Options for ${title}`]);
          await page.screenshot({ path: info.outputPath(`${title.slice(6)}.png`) });
          await page.keyboard.press('Escape');
        }
        api.push.test = { id: 't', duplicate: false, delivered: 0, reason: 'push-failed' };
        api.devices[0].push = {
          subscribed: true,
          confirmed: new Date().toISOString(),
          last_push: '0001-01-01T00:00:00Z',
          last_error: `the push service said ${'x'.repeat(120)}`,
        };
        await page.goto(settingsPage);
        await page.getByRole('button', { name: 'Send a test' }).click();
        await expect(page.getByText(/said xxx/)).toBeVisible();
        await fits(page, ['Send a test', 'Unmute everything from mini']);
        for (const row of await page.getByRole('switch').all()) {
          expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await page.screenshot({ path: info.outputPath('settings.png'), fullPage: true });
        await page.goto('/machine');
        await expect(page.locator('[data-devices]')).toContainText('Last push failed');
        await fits(page, []);
        await page.locator('[data-devices]').scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath('devices.png'), fullPage: true });
      });
    });
  }
}

for (const size of [
  sizes[0],
  sizes[2],
  { name: '320 px', viewport: { width: 320, height: 640 } },
]) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('what the settings and the menu say fits', async ({ page }, info) => {
        const shot = (name: string) =>
          page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
        const own = { kind: 'nearhost', name: 'leto' } as const;
        const { push, api } = await openAt(page, '/notifications?open=a', {
          notifications: [
            notification('a', 1, { source: own, app: undefined, event: 'opened' }),
            ...Array.from({ length: 14 }, (_, i) => notification(`n${i}`, i + 2)),
          ],
        });
        await options(page, 'Title a').click();
        const menu = (await page.getByRole('menu').boundingBox())!;
        expect(menu.x).toBeGreaterThanOrEqual(0);
        expect(menu.x + menu.width).toBeLessThanOrEqual(size.viewport.width);
        await shot('1-detail-menu');
        await page.getByRole('menuitemcheckbox').click();
        await expect(said(page)).toContainText('no longer hears about documents, media and ports');
        await fits(page, ['Undo']);
        await shot('2-detail-undo');
        await page.getByRole('link', { name: 'All notifications' }).click();
        await options(page, 'Title n0').click();
        await page.getByRole('menuitem', { name: 'Mute backup on mini' }).click();
        await expect(said(page)).toContainText('Muted on this device');
        await fits(page, ['Undo']);
        // Above the sections' bar, which a narrow screen has.
        const bar = (await said(page).boundingBox())!;
        const tabs = await page.locator('nav.tabs').boundingBox();
        expect(bar.y + bar.height).toBeLessThanOrEqual(tabs?.y ?? size.viewport.height);
        await shot('3-list-undo');

        await push.permit('denied');
        await page.goto(settingsPage);
        await expect(stopped(page)).toBeVisible();
        await expect(toggle(page, device)).toBeChecked();
        await fits(page, []);
        await shot('4-stopped');
        await toggle(page, device).click();
        await expect(stopped(page)).toHaveCount(0);
        await page.reload();
        await expect(page.getByText(blocked)).toBeVisible();
        await shot('5-denied');
        await push.permit('granted');
        api.on('PUT /api/v1/push/subscription', () => refusal);
        await page.reload();
        await expect(page.getByText(blocked)).toHaveCount(0);
        await toggle(page, device).click();
        await expect(page.getByText(/turn on notifications: The disk is full/)).toBeVisible();
        await fits(page, ['Try again']);
        await shot('6-off-error');
        api.on('GET /api/v1/push', () => refusal);
        await page.reload();
        await expect(page.getByText(/check notifications: The disk is full/)).toBeVisible();
        await fits(page, ['Try again']);
        await shot('7-loading-error');
      });
    });
  }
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

// A core that joined another: the other one's app is the one this device is to have.
const here = (page: Page) => page.getByRole('button', { name: 'Turn on here too' });
const throughLeto = 'Notifications come through Nearhost on leto.';
const twice = "Do this only on a device that doesn't have leto's app, or each one comes twice.";
const joined = {
  session: { machine: 'mini' },
  push: { through: 'leto' },
  notifications: [aws],
} satisfies FakeApiOptions;
const theirs = (id: string, extra: Parameters<typeof notification>[2] = {}) =>
  notification(id, 1, { core: 'core-2', from: 'mini', ...extra });

test.describe('on a core that joined another', () => {
  test('says where they come from, and sends nothing, at launch or on coming back', async ({
    page,
  }) => {
    const { push, api } = await start(page, { permission: 'granted' }, joined);
    await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto('/blank');
    // As it was before the core joined.
    await wantPushes(page);
    await page.goto('/notifications');
    await expect(page.getByText(throughLeto)).toBeVisible();
    await expect(page.getByText(twice)).toBeVisible();
    await expect(here(page)).toHaveAccessibleDescription(twice);
    await expect(enable(page)).toHaveCount(0);
    const reads = () => api.requests.filter((r) => r.path === '/api/v1/push').length;
    const before = reads();
    await reopen(page);
    await expect.poll(reads).toBeGreaterThan(before);
    await settled(page);
    expect(await push.endpoint()).toBeNull();
    expect(api.push.sent).toEqual([]);
    // The overview offers what can be done here, and this is done on leto.
    await page.goto('/');
    await settled(page);
    await expect(offer(page)).toHaveCount(0);
  });

  test('turns them on here too, renews them, and turns them off again', async ({ page }) => {
    const { push, api } = await start(page, {}, joined);
    await page.goto('/notifications');
    await here(page).click();
    await expect(offer(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    expect(await push.asked()).toBe(1);
    expect(api.push.sent.map((r) => r.body)).toMatchObject([{ anyway: true }]);
    await page.reload();
    await expect.poll(() => api.push.sent.length).toBe(2);
    expect(api.push.sent[1].body).not.toHaveProperty('anyway');
    await page.goto(settingsPage);
    await toggle(page, device).click();
    await expect(page.getByText(throughLeto)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    // And on once more, from the settings.
    await here(page).click();
    await expect(toggle(page, device)).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  });

  test('says why it couldn’t, and still where they come from', async ({ page }) => {
    const { api } = await start(page, {}, joined);
    api.on('PUT /api/v1/push/subscription', () => refusal);
    await page.goto('/notifications');
    await here(page).click();
    await expect(page.getByText("Couldn't turn on notifications: The disk is full")).toBeVisible();
    await expect(page.getByText(throughLeto)).toBeVisible();
    await expect(here(page)).toBeVisible();
  });

  test('has no button in a tab on iOS, which can’t take them', async ({ page }) => {
    await start(page, { browser: 'ios-tab' }, joined);
    await page.goto('/notifications');
    await expect(page.getByText(throughLeto)).toBeVisible();
    await expect(here(page)).toHaveCount(0);
    await expect(page.getByText(twice)).toHaveCount(0);
  });

  for (const scheme of schemes) {
    for (const width of [320, 1194]) {
      test(`it fits ${width} px, ${scheme}`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 800 });
        const own = notification('own', 3, { title: 'Backup done' });
        const long = theirs('long', { from: 'm'.repeat(60), title: 'Backup failed' });
        await start(
          page,
          {},
          { ...joined, notifications: [theirs('a', { from: 'leto' }), own, long] },
        );
        await page.goto('/notifications');
        await expect(here(page)).toBeVisible();
        await expect(rows(page)).toHaveCount(3);
        await fits(page, ['Turn on here too']);
        await page.screenshot({ path: info.outputPath('through.png') });
        await page.goto('/notifications?open=long&core=core-2');
        await expect(detail(page)).toBeVisible();
        await fits(page, []);
        await page.screenshot({ path: info.outputPath('detail.png') });
      });
    }
  }
});

test.describe('from a linked core', () => {
  test('one is listed with its machine, and raises no banner', async ({ page }) => {
    const { come, api } = await openAt(page, '/notifications');
    await come(now('theirs', { core: 'core-2', from: 'mini', ...high }), now('own', high));
    await expect(banner(page, 'own')).toBeVisible();
    await expect(banner(page, 'theirs')).toHaveCount(0);
    await expect.poll(() => shownOf(api)).toEqual(['own']);
    const row = rows(page).filter({ hasText: 'Title theirs' });
    await expect(row.locator('.from')).toContainText('from mini');
    await expect(rows(page).filter({ hasText: 'Title own' }).locator('.from')).not.toContainText(
      'from mini',
    );
  });

  test('a request has the other app to open, and no answer here; it is marked as read', async ({
    page,
  }) => {
    const link = 'https://nearhost.mini.example.dev/approve/r1';
    const source = { kind: 'nearhost', name: 'mini' } as const;
    const { api } = await installed(page, {
      notifications: [theirs('request:r1', { event: 'requests', source, app: undefined, link })],
    });
    await page.goto('/notifications');
    await rows(page).getByRole('link').click();
    await expect(detail(page).locator('.from')).toContainText('from mini');
    await expect(page.getByRole('link', { name: 'Open in Safari' })).toHaveAttribute(
      'href',
      `x-safari-${link}`,
    );
    await expect(page.getByRole('link', { name: 'Open the request' })).toHaveCount(0);
    await expect.poll(() => marked(api)).toEqual([{ ids: ['request:r1'] }]);
  });

  test('a push is shown by its own text, though the core has its ID for another', async ({
    page,
  }) => {
    const { api } = await installed(page, { notifications: [notification('a', 5)] });
    await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto('/blank');
    await wantPushes(page);
    const source = { kind: 'token', name: 'ci' } as const;
    await keepPushes(page, [
      { v: 1, ...notification('a', 1, { core: 'core-2', source, title: 'Build failed' }) },
    ]);
    await page.goto('/notifications?open=a&core=core-2');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Build failed');
    await settled(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Build failed');
    await page.goto('/notifications?open=a&core=core-1');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Title a');
    await expect.poll(() => marked(api).length).toBeGreaterThan(0);
  });

  test('a delivered one stays as the core’s own of its ID is read', async ({ page }) => {
    const { push, api, next } = await openAt(page, '/', { notifications: [notification('a', 5)] });
    const own = { kind: 'machine', name: 'mini' } as const;
    const ci = { kind: 'token', name: 'ci' } as const;
    await push.deliver({ id: 'a', core: 'core-2', source: ci });
    await api.send(envelope(next(), { kind: 'read', ids: ['a'] }));
    await settled(page);
    expect(await push.delivered()).toEqual(['a']);
    await push.deliver({ id: 'b', core: 'core-1', source: own });
    await api.send(envelope(next(), { kind: 'read', ids: ['b'] }));
    await expect.poll(() => push.delivered()).toEqual([]);
  });
});

// The core says `config` once it has been linked or no longer is, and `reset` in its place to an app
// that fell behind.
test.describe('as the core is linked or unlinked while the app is open', () => {
  type Opened = Awaited<ReturnType<typeof openAt>>;
  const say = ({ api, next }: Opened, kind: 'config' | 'reset') =>
    api.send(envelope(next(), { kind }));
  const join = ({ api }: Opened) => {
    Object.assign(api.push.info!, { through: 'leto', endpoint: '' });
  };
  const reads = (api: Api) => api.requests.filter((r) => r.path === '/api/v1/push').length;

  for (const kind of ['config', 'reset'] as const) {
    test(`it follows both, told by ${kind}, and an alert after each`, async ({ page }) => {
      const app = await openAt(page, '/notifications', { session: { machine: 'mini' } });
      const { api, come, push } = app;
      await expect.poll(() => api.push.sent.length).toBe(1);
      join(app);
      await say(app, kind);
      await expect(page.getByText(throughLeto)).toBeVisible();
      // leto pushes it, to its own app.
      await come(now('joined', high));
      await expect(titles(page)).toHaveText(['Title joined']);
      await expect(banner(page)).toHaveCount(0);
      expect(api.push.sent).toHaveLength(1);

      delete api.push.info!.through;
      await say(app, kind);
      await expect(page.getByText(throughLeto)).toHaveCount(0);
      await expect.poll(() => api.push.sent.length).toBe(2);
      expect(api.push.sent[1].body).not.toHaveProperty('anyway');
      await expect.poll(() => api.push.info!.endpoint).toBe(await push.endpoint());
      await come(now('unlinked', high));
      await expect(banner(page, 'unlinked')).toBeVisible();
      await expect.poll(() => shownOf(api)).toEqual(['unlinked']);
    });
  }

  test('the other machine’s go and come with the link, and the list stays where it is', async ({
    page,
  }) => {
    const own = Array.from({ length: 30 }, (_, i) => notification(`own-${i}`, i + 1));
    const theirs = notification('theirs', 50, { from: 'leto', core: 'core-2' });
    const app = await openAt(page, '/notifications', { notifications: [...own, theirs] });
    const { api } = app;
    await expect(rows(page)).toHaveCount(31);
    await expect(dots(page)).toHaveCount(31);
    const link = rows(page).nth(20).locator('a');
    await link.focus();
    await link.scrollIntoViewIfNeeded();
    const first = await link.elementHandle();
    const place = await link.boundingBox();
    const stays = async () => {
      await expect(link).toBeFocused();
      expect(await link.evaluate((now, was) => now === was, first)).toBe(true);
      expect(await link.boundingBox()).toEqual(place);
    };

    api.notifications = own;
    await say(app, 'config');
    await expect(rows(page)).toHaveCount(30);
    await expect(dots(page)).toHaveCount(30);
    await stays();

    api.notifications = [...own, theirs];
    await say(app, 'config');
    await expect(rows(page)).toHaveCount(31);
    await stays();
  });

  test('it asks again when the core couldn’t say', async ({ page }) => {
    const app = await openAt(page, '/notifications');
    const { api } = app;
    await expect.poll(() => api.push.sent.length).toBe(1);
    join(app);
    let fails = 1;
    api.on('GET /api/v1/push', () => (fails-- > 0 ? refusal : { body: api.push.info }));
    await say(app, 'config');
    await expect.poll(() => fails).toBe(0);
    await expect(page.getByText('The disk is full')).toHaveCount(0);
    await expect(page.getByText(throughLeto)).toBeVisible();
  });

  /** The core fails at the next subscription, and takes those after it. */
  const failOnce = (api: Api) => {
    let fails = 1;
    api.on('PUT /api/v1/push/subscription', ({ body }) => {
      if (fails-- > 0) return refusal;
      api.push.info!.endpoint = (body as { endpoint: string }).endpoint;
      return { status: 204 };
    });
  };

  test('it is subscribed again after an unlink, though the core fails first', async ({ page }) => {
    const app = await openAt(page, '/notifications');
    const { api, push } = app;
    await expect.poll(() => api.push.sent.length).toBe(1);
    join(app);
    await say(app, 'config');
    await expect(page.getByText(throughLeto)).toBeVisible();
    delete api.push.info!.through;
    failOnce(api);
    await say(app, 'config');
    await expect.poll(() => api.push.info!.endpoint).not.toBe('');
    expect(api.push.info!.endpoint).toBe(await push.endpoint());
    expect(api.push.sent).toHaveLength(3);
  });

  test('Try again stays, with its focus, while the core keeps failing', async ({ page }) => {
    const app = await openAt(page, settingsPage);
    const { api, push } = app;
    await expect.poll(() => api.push.sent.length).toBe(1);
    api.push.info!.endpoint = '';
    api.on('PUT /api/v1/push/subscription', () => refusal);
    await say(app, 'config');
    const button = page.getByRole('button', { name: 'Try again' });
    await button.focus();
    const first = await button.elementHandle();
    const tries = api.push.sent.length;
    await expect.poll(() => api.push.sent.length, { timeout: 15_000 }).toBe(tries + 2);
    await page.waitForTimeout(300);
    await expect(button).toBeFocused();
    expect(await button.evaluate((now, was) => now === was, first)).toBe(true);
    // Pressing it tries at once, and leaves it there too. By the keyboard: Safari focuses no button
    // that is clicked.
    await button.press('Enter');
    await expect.poll(() => api.push.sent.length).toBe(tries + 3);
    await expect(page.getByText('The disk is full')).toBeVisible();
    await expect(button).toBeFocused();
    // The one it lost, and one in its place.
    expect(await push.made()).toBe(2);
  });

  test('it is subscribed again as it is reopened, though the core fails first', async ({
    page,
  }) => {
    const { api, push } = await openAt(page, '/notifications');
    await expect.poll(() => api.push.sent.length).toBe(1);
    // Its push service ended the one it had.
    api.push.info!.endpoint = '';
    failOnce(api);
    await reopen(page);
    await expect.poll(() => api.push.info!.endpoint).not.toBe('');
    expect(api.push.info!.endpoint).toBe(await push.endpoint());
  });

  test('an ordinary config change reads once, and nothing on the page moves', async ({ page }) => {
    const app = await openAt(page, settingsPage);
    const { api, next } = app;
    await expect.poll(() => api.push.sent.length).toBe(1);
    const row = toggle(page, 'New projects');
    await row.focus();
    await settled(page);
    const changes = await page.evaluateHandle(() => {
      const seen: string[] = [];
      new MutationObserver((all) => seen.push(...all.map((m) => m.type))).observe(
        document.querySelector('main')!,
        { childList: true, subtree: true, attributes: true, characterData: true },
      );
      return seen;
    });
    const before = reads(api);
    await api.send(
      envelope(next(), { kind: 'config' }),
      envelope(next(), { kind: 'config' }),
      envelope(next(), { kind: 'config' }),
    );
    await expect.poll(() => reads(api)).toBe(before + 1);
    await page.waitForTimeout(600);
    expect(reads(api)).toBe(before + 1);
    expect(api.push.sent).toHaveLength(1);
    expect(await changes.jsonValue()).toEqual([]);
    await expect(row).toBeFocused();
  });

  test('a change that comes by itself takes no focus in the settings', async ({ page }) => {
    const app = await openAt(page, settingsPage);
    await expect(toggle(page, device)).toBeChecked();
    join(app);
    await say(app, 'config');
    await expect(page.getByText(throughLeto)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
    delete app.api.push.info!.through;
    await say(app, 'config');
    await expect(toggle(page, device)).toBeChecked();
    await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
  });
});
