import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { fakeApi, type FakeApi } from './fake-api.js';
import { keepPushes, wantPushes, watchLeaving } from './fake-push.js';
import { canvas, notification, project } from './fixtures.js';
import type { State } from '../src/lib/api/types.js';
import { schemes, sizes } from './sizes.js';

// Offline: the service worker keeps the app's shell, so a reload without a network shows the app
// and says it can't reach the machine, never a browser's error page; it never keeps the API's
// answers. And the offline view itself: shown at once when the core hasn't answered since the app
// loaded, after 10 s of a lost connection otherwise, gone once it is live, with Try again.

/**
 * Makes the core unreachable for the API, as a network that is gone does: every /api request
 * fails, whatever the fake would answer. Routes added later win, so this goes after fakeApi.
 */
async function unreachable(page: Page) {
  const gate = { down: false, refused: [] as string[] };
  await page.route('**/api/**', (route) => {
    if (!gate.down) return route.fallback();
    gate.refused.push(new URL(route.request().url()).pathname);
    return route.abort('internetdisconnected');
  });
  return gate;
}

// The service worker that controls the page, once it is activated.
async function workerReady(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active!;
    if (worker.state !== 'activated') {
      await new Promise<void>((resolve) =>
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') resolve();
        }),
      );
    }
  });
}

// Notes in the page whether the new-version bar ever showed, however briefly.
async function watchForUpdateBar(page: Page) {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-update]'))
        (window as { sawUpdate?: boolean }).sawUpdate = true;
    }).observe(document, { childList: true, subtree: true });
  });
}

async function setOffline(context: BrowserContext, gate: { down: boolean }, offline: boolean) {
  gate.down = offline;
  await context.setOffline(offline);
}

const offlineView = (page: Page) => page.locator('[data-offline]');

test.describe('the service worker', () => {
  // playwright.config.ts blocks the worker everywhere else.
  test.use({ viewport: sizes[0].viewport, colorScheme: 'dark', serviceWorkers: 'allow' });

  test('is the build’s service-worker.js, registered for the whole app', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/');
    await workerReady(page);
    const registration = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      return { scope: r.scope, script: r.active!.scriptURL };
    });
    expect(new URL(registration.scope).pathname).toBe('/');
    expect(new URL(registration.script).pathname).toBe('/service-worker.js');
  });

  test('after one visit, a reload offline shows the shell and the offline view', async ({
    page,
    context,
  }) => {
    await fakeApi(page, { state: canvas });
    const gate = await unreachable(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    await workerReady(page);

    await setOffline(context, gate, true);
    await page.reload();
    // The app's own shell, from the cache: the header, the machine it last answered as and why.
    await expect(page.locator('header')).toBeVisible();
    await expect(offlineView(page)).toBeVisible();
    await expect(offlineView(page).getByRole('heading', { level: 1 })).toHaveText(
      "Can't reach leto",
    );
    await expect(offlineView(page)).toContainText(/Last answered at \d{1,2}:\d{2}/);
    await expect(offlineView(page).getByRole('listitem')).toHaveCount(3);
    await expect(page.locator('[data-connection]')).toHaveText("Can't reach leto");
    // Nothing from before is shown as if it were live.
    await expect(page.getByRole('heading', { name: 'storefront' })).toHaveCount(0);

    // A route of the app loads from the shell too.
    await page.goto('/projects/storefront');
    await expect(offlineView(page)).toBeVisible();
  });

  test('an old /documents address opened offline ends at its place under Files', async ({
    page,
    context,
  }) => {
    await fakeApi(page, { state: canvas });
    const gate = await unreachable(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    await workerReady(page);

    await setOffline(context, gate, true);
    // A cold start of the app at the old address, from the cached shell.
    const cold = await context.newPage();
    (await unreachable(cold)).down = true;
    await cold.goto('/documents/T1/docs/my%20plan.md?from=push#totals');
    await expect(offlineView(cold)).toBeVisible();
    await expect(cold).toHaveURL(/\/files\/d\/T1\/docs\/my%20plan\.md\?from=push#totals$/);
  });

  test('the kept notifications are listed without the core, and a tap still opens a link', async ({
    page,
    context,
  }) => {
    const left = await watchLeaving(page);
    await fakeApi(page, { state: canvas });
    const gate = await unreachable(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    await workerReady(page);
    const link = 'https://device.sso.example.com/?user_code=ABCD-EFGH';
    await keepPushes(page, [
      { v: 1, ...notification('old', 30) },
      { v: 1, ...notification('aws', 2, { title: 'Sign in to AWS', link }) },
    ]);

    await setOffline(context, gate, true);
    await page.goto('/notifications?open=aws&go');
    await expect.poll(left).toEqual([{ to: link, from: '/notifications?open=aws' }]);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to AWS');

    await page.goto('/notifications');
    await expect(
      page.getByText("Can't reach leto. These are the ones kept on this device."),
    ).toBeVisible();
    await expect(page.locator('[data-notification] .title')).toHaveText([
      'Sign in to AWS',
      'Title old',
    ]);
    await expect(offlineView(page)).toHaveCount(0);
    await page.goto('/notifications?open=unknown&go');
    await expect(page.getByText('Its link opens as soon as leto answers.')).toBeVisible();
    await page.goto('/notifications?open=unknown');
    await expect(page.getByText(/this device hasn't kept that notification/)).toBeVisible();
    expect(await left()).toHaveLength(1);
  });

  test('a tap on the other core’s goes on at once while this one swallows requests', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a controlled page’s requests');
    const left = await watchLeaving(page);
    await fakeApi(page, { state: canvas });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    await workerReady(page);
    const link = 'https://nearhost.mini.example.dev/approve/a1';
    await keepPushes(page, [{ v: 1, ...notification('a', 1, { core: 'core-2', link }) }]);

    // As through a VPN with no route: no request gets an answer, nor fails.
    const asked: string[] = [];
    await page.context().route('**/*', (route) => {
      asked.push(new URL(route.request().url()).pathname);
    });
    await page.route('**/api/**', () => {});
    const from = Date.now();
    await page.goto('/notifications?open=a&core=core-2&go');
    await expect.poll(left).toEqual([{ to: link, from: '/notifications?open=a&core=core-2' }]);
    // The worker gives a navigation 4 s to be answered.
    expect(Date.now() - from).toBeLessThan(3000);
    expect(asked).not.toContain('/notifications');
  });

  test('a tap that goes on is answered by the network when the cache can’t be read', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium gives the worker to the test');
    await fakeApi(page, { state: canvas });
    await page.goto('/');
    await workerReady(page);
    const [worker] = context.serviceWorkers();
    await worker.evaluate(() => {
      CacheStorage.prototype.match = () => Promise.reject(new DOMException('no', 'UnknownError'));
    });
    await page.goto('/notifications?open=unknown&go');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Notification');
  });

  test('shows and keeps a push, and a tap on it opens the app’s page', async ({
    page,
    context,
    browserName,
  }) => {
    // Playwright reaches into a service worker in Chromium only.
    test.skip(browserName !== 'chromium', 'only Chromium gives the worker to the test');
    await fakeApi(page, { state: canvas });
    await page.goto('/');
    await workerReady(page);
    const [worker] = context.serviceWorkers();
    await wantPushes(page);

    // No browser here has a push service or a notification to tap, so the worker is sent plain
    // events, and what it asks of the browser is stood in for.
    const did = await worker.evaluate(async () => {
      const scope = self as unknown as {
        registration: { showNotification: (title: string) => Promise<void> };
        clients: { openWindow: (url: string) => Promise<null> };
        fetch: typeof fetch;
      };
      const shown: string[] = [];
      const opened: string[] = [];
      scope.registration.showNotification = async (title) => void shown.push(title);
      scope.clients.openWindow = async (url) => {
        opened.push(url);
        return null;
      };
      const told: string[] = [];
      scope.fetch = async (input, init) => {
        if (init?.method !== 'POST') return new Response('{"csrf":"token"}');
        told.push(`${input as string} ${init.body as string}`);
        return new Response(null, { status: 204 });
      };
      async function dispatch(type: string, fields: object) {
        let done: Promise<unknown> | undefined;
        const event = Object.assign(new Event(type), {
          waitUntil: (promise: Promise<unknown>) => void (done = promise),
        });
        for (const [name, value] of Object.entries(fields)) {
          Object.defineProperty(event, name, { value });
        }
        self.dispatchEvent(event);
        await done;
      }
      const push = { id: 'n1', title: 'Backup failed', link: '/approve/a1' };
      await dispatch('push', { data: { text: () => JSON.stringify(push) } });
      await dispatch('notificationclick', {
        notification: { data: { id: 'n1', link: '/approve/a1' }, close: () => {} },
      });
      return { shown, opened, told };
    });

    expect(did.shown).toEqual(['Backup failed']);
    expect(did.opened).toEqual([new URL('/approve/a1', page.url()).href]);
    expect(did.told).toEqual(['/api/v1/notifications/read {"ids":["n1"]}']);
    const kept = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('nearhost-notifications');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const get = open.result.transaction('items').objectStore('items').get('n1');
            get.onsuccess = () => {
              open.result.close();
              resolve(get.result);
            };
          };
        }),
    );
    expect(kept).toMatchObject({ id: 'n1', title: 'Backup failed', link: '/approve/a1' });
  });

  test('clears the old page’s shell cache and older builds’ caches once it activates', async ({
    page,
  }) => {
    // What a device that had the old page (its /sw.js) or an older build keeps, made before the
    // worker installs: installing fetches the whole build, so these are there first.
    await page.addInitScript(() => {
      void caches
        .open('nearhost-shell-0.16.0')
        .then((c) => c.put('/offline.html', new Response('old')));
      void caches.open('nearhost-app-1').then((c) => c.put('/index.html', new Response('old')));
      void caches.open('not-ours').then((c) => c.put('/x', new Response('x')));
    });
    await fakeApi(page, { state: canvas });
    await page.goto('/');
    await workerReady(page);
    await expect
      .poll(() => page.evaluate(() => caches.keys()))
      .toEqual(expect.arrayContaining(['not-ours']));
    const names = await page.evaluate(() => caches.keys());
    expect(names.filter((n) => n.startsWith('nearhost-'))).toHaveLength(1);
    expect(names.find((n) => n.startsWith('nearhost-'))).toMatch(/^nearhost-app-\d+$/);
    expect(names).not.toContain('nearhost-app-1');
  });

  test('takes over at once from the old page’s worker, its /sw.js', async ({
    page,
    context,
    browserName,
  }) => {
    // The old page's worker is served by a route mock, which only Chromium applies to a worker's
    // own script.
    test.skip(browserName !== 'chromium', 'only Chromium routes a service worker’s script');
    await context.route('**/sw.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: [
          "self.addEventListener('install', () => self.skipWaiting());",
          "self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));",
          "self.addEventListener('fetch', () => {});",
        ].join('\n'),
      }),
    );
    await fakeApi(page, { state: canvas });
    await watchForUpdateBar(page);
    // A device that had the old page: its worker is in charge of the whole origin, before the app
    // ever loads.
    await page.goto('/manifest.webmanifest');
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const worker = (await navigator.serviceWorker.ready).active!;
      if (worker.state === 'activated') return;
      await new Promise<void>((resolve) =>
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') resolve();
        }),
      );
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    const scripts = () =>
      page.evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration('/');
        return {
          active: r?.active && new URL(r.active.scriptURL).pathname,
          waiting: r?.waiting && new URL(r.waiting.scriptURL).pathname,
          controller:
            navigator.serviceWorker.controller &&
            new URL(navigator.serviceWorker.controller.scriptURL).pathname,
        };
      });
    // The open page, which the old worker controlled, is the app's worker's now, nothing waiting.
    await expect
      .poll(scripts, { timeout: 15_000 })
      .toEqual({ active: '/service-worker.js', waiting: null, controller: '/service-worker.js' });
    // The takeover offered no new version at any point, and reloaded nothing.
    expect(await page.evaluate(() => (window as { sawUpdate?: boolean }).sawUpdate)).toBeFalsy();
  });

  // A next build: this one's worker with a line more, which answers /__build with "next", so the
  // page can tell which worker it has. A server of its own gives it at url once next.on is set, and
  // all else from this build. A route mock wouldn't do: Chromium also asks for the worker by itself,
  // a while after each navigation, past Playwright's routes. It would then get this build's again,
  // and the page would rightly offer that as a new version.
  async function nextBuild(context: BrowserContext) {
    const from = test.info().project.use.baseURL!;
    const next = { on: false, url: '' };
    const server = createServer((request, response) => {
      void (async () => {
        const answer = await context.request.get(new URL(request.url!, from).href, {
          headers: { accept: request.headers.accept ?? '*/*' },
        });
        const body = [await answer.body()];
        if (next.on && request.url === '/service-worker.js')
          body.push(
            Buffer.from(`
self.addEventListener('fetch', (e) => {
  if (new URL(e.request.url).pathname === '/__build') e.respondWith(new Response('next'));
});`),
          );
        const type = answer.headers()['content-type'] ?? 'application/octet-stream';
        response.writeHead(answer.status(), { 'content-type': type, 'cache-control': 'no-cache' });
        response.end(Buffer.concat(body));
      })().catch(() => response.destroy());
    });
    await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
    context.on('close', () => {
      server.close();
      server.closeAllConnections();
    });
    next.url = `http://localhost:${(server.address() as AddressInfo).port}/`;
    return next;
  }

  // The app loaded once, its worker installed and in control: the first install.
  async function installed(page: Page, state: Partial<State> = canvas, url = '/') {
    await fakeApi(page, { state });
    await page.goto(url);
    await expect(page.locator('[data-connection]')).toHaveText('Live');
    await workerReady(page);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  }

  // As the app does when it becomes visible again. Not by register(), which the app calls with type
  // module: with another type it has the same script installed anew, as one more version.
  async function checkForUpdate(page: Page) {
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
  }

  const build = (page: Page) => page.evaluate(() => fetch('/__build').then((r) => r.text()));
  const updateBar = (page: Page) => page.locator('[data-update]');

  test('offers no new version on its first install', async ({ page }) => {
    // The first install claims the page: a new controller, which is no new version.
    await installed(page);
    await expect(updateBar(page)).toHaveCount(0);
  });

  test('offers the next build’s worker, and Reload moves the open page to it', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a controlled page’s requests');
    const next = await nextBuild(context);
    await installed(page, canvas, next.url);
    expect(await build(page)).not.toBe('next');
    const bar = updateBar(page);
    await expect(bar).toHaveCount(0);

    next.on = true;
    await checkForUpdate(page);
    // The next build waits: the open page keeps this one's worker until it is asked.
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await expect(bar).toContainText('A new version of Nearhost is ready.');
    expect(await build(page)).not.toBe('next');

    const reloaded = page.waitForEvent('load');
    await bar.getByRole('button', { name: 'Reload' }).click();
    await reloaded;
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    expect(await build(page)).toBe('next');
    expect(
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration('/');
        return {
          waiting: !!registration?.waiting,
          controlled: !!navigator.serviceWorker.controller,
        };
      }),
    ).toEqual({ waiting: false, controlled: true });
    await expect(bar).toHaveCount(0);
  });

  test('Not now hides the new version for the session', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a controlled page’s requests');
    const next = await nextBuild(context);
    await installed(page, canvas, next.url);
    next.on = true;
    await checkForUpdate(page);
    const bar = updateBar(page);
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await bar.getByRole('button', { name: 'Not now' }).click();
    await expect(bar).toHaveCount(0);
    // A reload in the same session keeps the next build waiting, and the bar away.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    expect(
      await page.evaluate(
        async () => !!(await navigator.serviceWorker.getRegistration('/'))?.waiting,
      ),
    ).toBe(true);
    expect(await build(page)).not.toBe('next');
    await expect(bar).toHaveCount(0);
  });

  test('on a wide screen the bar leaves a short page unscrolled', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a controlled page’s requests');
    const next = await nextBuild(context);
    await installed(page, { projects: {}, sites: {} }, next.url);
    next.on = true;
    await checkForUpdate(page);
    await expect(updateBar(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('nav.sidebar')).toBeVisible();
    const sizes = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      view: window.innerHeight,
    }));
    expect(sizes.scroll).toBeLessThanOrEqual(sizes.view);
  });

  test('another tab’s Reload: a visible tab says so, and its Reload loads the new build', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a controlled page’s requests');
    const next = await nextBuild(context);
    await installed(page, canvas, next.url);
    const other = await context.newPage();
    await installed(other, canvas, next.url);
    next.on = true;
    await checkForUpdate(page);
    await expect(updateBar(page)).toBeVisible({ timeout: 15_000 });
    await expect(updateBar(other)).toHaveAttribute('data-update', 'ready');

    const reloaded = page.waitForEvent('load');
    await updateBar(page).getByRole('button', { name: 'Reload' }).click();
    await reloaded;
    // The other tab, visible, may hold what someone typed: it is told, not reloaded.
    await expect(updateBar(other)).toHaveAttribute('data-update', 'updated');
    await expect(updateBar(other)).toContainText('Nearhost was updated in another tab.');
    await expect(other.getByRole('status').filter({ has: updateBar(other) })).toHaveCount(1);
    const otherReloaded = other.waitForEvent('load');
    await updateBar(other).getByRole('button', { name: 'Reload' }).click();
    await otherReloaded;
    await expect(other.locator('[data-connection]')).toHaveText('Live');
    expect(await build(other)).toBe('next');
    await expect(updateBar(other)).toHaveCount(0);
  });

  test('another tab’s Reload: a hidden tab reloads at once', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a controlled page’s requests');
    const next = await nextBuild(context);
    await installed(page, canvas, next.url);
    const other = await context.newPage();
    await installed(other, canvas, next.url);
    next.on = true;
    await checkForUpdate(page);
    await expect(updateBar(other)).toBeVisible({ timeout: 15_000 });
    // Headless Chromium shows every page: this one says it is hidden, as a tab in the background.
    await other.evaluate(() =>
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }),
    );
    const otherReloaded = other.waitForEvent('load');
    const reloaded = page.waitForEvent('load');
    await updateBar(page).getByRole('button', { name: 'Reload' }).click();
    await Promise.all([reloaded, otherReloaded]);
    await expect(other.locator('[data-connection]')).toHaveText('Live');
    expect(await build(other)).toBe('next');
    await expect(updateBar(other)).toHaveCount(0);
  });

  test('turning notifications on under an older worker without push has this build’s take over first', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only Chromium routes a service worker’s script');
    // The worker of the build before notifications: it knows the page's skip-waiting message, and
    // nothing of pushes.
    const older = { on: true };
    await context.route('**/service-worker.js', (route) =>
      older.on
        ? route.fulfill({
            contentType: 'text/javascript',
            body: [
              "self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));",
              "self.addEventListener('message', (e) => {",
              "  if (e.data?.type === 'skip-waiting') self.skipWaiting();",
              '});',
              "self.addEventListener('fetch', () => {});",
            ].join('\n'),
          })
        : route.fallback(),
    );
    // Headless Chromium allows no notifications and has no push service. The workers are real, and
    // so is the push that one is sent.
    await page.addInitScript(() => {
      const w = window as { waitingAtSubscribe?: boolean; sawUpdated?: boolean };
      new MutationObserver(() => {
        if (document.querySelector('[data-update="updated"]')) w.sawUpdated = true;
      }).observe(document, { childList: true, subtree: true, attributes: true });
      Object.defineProperty(window, 'Notification', {
        value: { permission: 'granted', requestPermission: () => Promise.resolve('granted') },
      });
      let subscription: object | null = null;
      PushManager.prototype.getSubscription = () =>
        Promise.resolve(subscription as PushSubscription | null);
      PushManager.prototype.subscribe = async (options) => {
        const registration = await navigator.serviceWorker.ready;
        w.waitingAtSubscribe = !!registration.waiting;
        const endpoint = 'https://push.example.com/1';
        subscription = {
          endpoint,
          options,
          toJSON: () => ({ endpoint, keys: { auth: 'YXV0aA', p256dh: 'BA' } }),
          unsubscribe: () => Promise.resolve(true),
        };
        return subscription as PushSubscription;
      };
    });
    const api = await fakeApi(page, { state: canvas, push: {} });

    await page.goto('/manifest.webmanifest');
    await page.evaluate(() => navigator.serviceWorker.register('/service-worker.js'));
    await workerReady(page);
    older.on = false;
    await page.goto('/');
    await checkForUpdate(page);
    await expect(updateBar(page)).toHaveAttribute('data-update', 'ready', { timeout: 15_000 });
    await page.evaluate(() => ((window as { same?: boolean }).same = true));

    await page.getByRole('button', { name: 'Enable notifications' }).click();
    await expect.poll(() => api.push.sent.length, { timeout: 15_000 }).toBe(1);
    // The newest worker is the one that is active now; the browser shows nothing here, so what it
    // is asked to show is noted.
    const worker = context.serviceWorkers().at(-1)!;
    await worker.evaluate(() => {
      const scope = self as unknown as {
        shown: string[];
        registration: { showNotification: (title: string) => Promise<void> };
      };
      scope.shown = [];
      scope.registration.showNotification = async (title) => void scope.shown.push(title);
    });
    const cdp = await context.newCDPSession(page);
    const registrationId = await new Promise<string>((resolve) => {
      cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
        if (registrations[0]) resolve(registrations[0].registrationId);
      });
      void cdp.send('ServiceWorker.enable');
    });
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: new URL(page.url()).origin,
      registrationId,
      data: JSON.stringify({ id: 'n1', title: 'Backup failed' }),
    });
    await expect
      .poll(() => worker.evaluate(() => (self as unknown as { shown: string[] }).shown))
      .toEqual(['Backup failed']);
    // It subscribed once the new worker was in charge. The page is of that build already, so it
    // neither reloaded nor spoke of another tab.
    await expect(updateBar(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => {
        const { waitingAtSubscribe, sawUpdated, same } = window as unknown as Record<
          string,
          unknown
        >;
        return { waitingAtSubscribe, sawUpdated, same };
      }),
    ).toEqual({ waitingAtSubscribe: false, sawUpdated: undefined, same: true });
  });

  test('keeps the shell and the build’s files, nothing of the core’s', async ({ page }) => {
    await fakeApi(page, { state: canvas });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    await workerReady(page);
    const kept = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) urls.push(new URL(request.url).pathname);
      }
      return urls;
    });
    expect(kept).toContain('/index.html');
    expect(kept).toContain('/manifest.webmanifest');
    expect(kept.some((p) => p.startsWith('/_app/immutable/'))).toBe(true);
    expect(
      kept.filter((p) => /^\/(api|d|pair|auth|\.well-known|\.nearhost)(\/|$)/.test(p)),
    ).toEqual([]);
  });

  // The next two follow the fake core through a page the worker controls. Playwright's WebKit
  // doesn't route such a page's requests to the route mocks, though the worker leaves them to the
  // network (it sends them to the preview server instead), so they run in Chromium only.
  const routedUnderWorker = 'Playwright WebKit does not route requests of a worker-controlled page';

  test('never serves the API from its cache, and is live again once back', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', routedUnderWorker);
    const api = await fakeApi(page, { state: { projects: { shop: project('running') } } });
    const gate = await unreachable(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'shop' })).toBeVisible();
    await workerReady(page);

    // The core's state changes between visits: the next visit shows the new one.
    api.state.projects = { cart: project('running') };
    await page.reload();
    await expect(page.getByRole('heading', { name: 'cart' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'shop' })).toHaveCount(0);

    // Offline, no state at all: not the last one from a cache.
    await setOffline(context, gate, true);
    await page.reload();
    await expect(offlineView(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'cart' })).toHaveCount(0);

    // And back online, the state the core has now.
    api.state.projects = { till: project('running') };
    await setOffline(context, gate, false);
    await expect(page.getByRole('heading', { name: 'till' })).toBeVisible();
    await expect(offlineView(page)).toHaveCount(0);
    await expect(page.locator('[data-connection]')).toHaveText('Live');
  });

  test('leaves the API to the network, where the fake answers it', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', routedUnderWorker);
    const api = await fakeApi(page, { state: canvas });
    await page.goto('/');
    await workerReady(page);
    await page.reload();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    // Under the worker, the page's own requests still reach the fake core.
    const before = api.requests.filter((r) => r.path === '/api/v1/state').length;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    expect(api.requests.filter((r) => r.path === '/api/v1/state').length).toBeGreaterThan(before);
  });
});

test.describe('the offline view', () => {
  test.use({ viewport: sizes[0].viewport, colorScheme: 'dark' });

  test('shows at once when the core has not answered since the app loaded', async ({ page }) => {
    await fakeApi(page, { state: canvas });
    const gate = await unreachable(page);
    gate.down = true;
    await page.goto('/');
    await expect(offlineView(page)).toBeVisible();
    // Never answered and never seen before: the machine is "this machine", and no time is made up.
    await expect(offlineView(page).getByRole('heading', { level: 1 })).toHaveText(
      "Can't reach this machine",
    );
    await expect(offlineView(page)).not.toContainText('Last answered');
    await expect(offlineView(page)).toContainText('nearhost status');
  });

  test('replaces a screen only after 10 s of a lost connection', async ({ page }) => {
    await page.clock.install();
    const api = await fakeApi(page, { state: canvas });
    const gate = await unreachable(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
    gate.down = true;
    await api.drop();
    await expect(page.locator('[data-connection]')).toHaveText("Can't reach leto");
    // At first the screen stays, saying how old it is.
    await expect(page.locator('[data-connection-notice]')).toBeVisible();
    await expect(offlineView(page)).toHaveCount(0);
    await page.clock.fastForward(9_000);
    await expect(offlineView(page)).toHaveCount(0);
    await page.clock.fastForward(1_500);
    await expect(offlineView(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'storefront' })).toHaveCount(0);
    await expect(offlineView(page)).toContainText(/Last answered at \d{1,2}:\d{2}/);
    // The sidebar stays, dimmed, its dot red.
    const sidebar = page.getByRole('navigation', { name: 'Nearhost' });
    await expect(sidebar.locator('[data-dimmed]')).toBeVisible();
    await expect(sidebar.locator('.dot[data-link="lost"]')).toBeVisible();
  });

  test('Try again reconnects, without waiting for the next try', async ({ page }) => {
    await page.clock.install();
    const api: FakeApi = await fakeApi(page, { state: canvas, open: false });
    const gate = await unreachable(page);
    gate.down = true;
    await page.goto('/');
    await expect(offlineView(page)).toBeVisible();
    // Time stops, a minute on: no try of the app's own comes now, so only the button can.
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 60_000);
    // The jump fires the try that was due (the first, after 1 s) once, and the next waits for time
    // that no longer passes.
    const reads = () => gate.refused.filter((p) => p === '/api/v1/state').length;
    await expect.poll(reads).toBe(2);

    const tryAgain = offlineView(page).getByRole('button', { name: 'Try again' });
    // Still unreachable: it tries, says so, and comes back to Try again.
    const before = reads();
    await tryAgain.click();
    await expect.poll(reads).toBe(before + 1);
    await expect(tryAgain).toBeEnabled();
    await expect(offlineView(page)).toBeVisible();

    gate.down = false;
    await tryAgain.click();
    await api.open();
    await expect(offlineView(page)).toHaveCount(0);
    await expect(page.locator('[data-connection]')).toHaveText('Live');
    await expect(page.getByRole('heading', { name: 'storefront' })).toBeVisible();
  });

  for (const size of sizes) {
    for (const scheme of schemes) {
      test.describe(`${size.name}, ${scheme}`, () => {
        test.use({ viewport: size.viewport, colorScheme: scheme });

        test('the view fits, and its Try again is reachable', async ({ page }) => {
          await page.addInitScript(() =>
            localStorage.setItem(
              'nearhost.lastAnswered',
              JSON.stringify({ machine: 'leto', at: new Date().toISOString() }),
            ),
          );
          await fakeApi(page, { state: canvas });
          const gate = await unreachable(page);
          gate.down = true;
          await page.goto('/');
          const view = offlineView(page);
          await expect(view.getByRole('heading', { level: 1 })).toHaveText("Can't reach leto");
          await expect(view).toContainText(/Last answered at \d{1,2}:\d{2}/);
          // The canvas's checks, the machine's name as it is written.
          await expect(view.getByRole('listitem')).toHaveText([
            /^1\s*This device is on the same network as leto, or Tailscale is connected\.$/,
            /^2\s*leto is switched on and awake\.$/,
            /^3\s*The core is running: nearhost status on leto says so\.$/,
          ]);
          const button = view.getByRole('button', { name: 'Try again' });
          await expect(button).toBeInViewport();
          const box = (await button.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(44);
          // Nothing runs off the side.
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow).toBe(0);
        });
      });
    }
  }
});

test.describe('when the core last answered', () => {
  test.use({ viewport: sizes[0].viewport });

  test('a heartbeat counts as an answer, kept at most once a minute', async ({ page }) => {
    await page.clock.install();
    const api = await fakeApi(page, { state: canvas });
    await page.goto('/');
    await expect(page.locator('[data-connection]')).toHaveText('Live');
    const kept = () =>
      page.evaluate(() => {
        const raw = localStorage.getItem('nearhost.lastAnswered');
        return raw ? Date.parse((JSON.parse(raw) as { at: string }).at) : 0;
      });
    await expect.poll(kept).toBeGreaterThan(0);
    const first = await kept();
    // Two minutes in which the core sends only its heartbeat, every 15 s.
    for (let i = 0; i < 8; i++) {
      await page.clock.fastForward(15_000);
      await api.heartbeat();
    }
    // Kept once in each new minute: two minutes on, at least one of them.
    await expect.poll(kept).toBeGreaterThanOrEqual(first + 60_000);
    await expect(page.locator('[data-connection]')).toHaveText('Live');
  });
});
