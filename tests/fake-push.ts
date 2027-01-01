// A stand-in for the browser's side of push, which headless browsers don't have and the blocked
// service worker couldn't give: the permission, its prompt, and the one subscription. It outlives a
// reload, as the browser's does, in the page's sessionStorage.
import type { Page } from '@playwright/test';
import type { NotificationSource } from '../src/lib/api/types.js';

export interface FakePushOptions {
  /** The permission before the app asks. */
  permission?: NotificationPermission;
  /** What the person answers the prompt with. */
  answer?: NotificationPermission;
  /** 'ios-tab' is Safari on an iPad or iPhone: no push at all outside the Home Screen. */
  browser?: 'desktop' | 'ios-tab' | 'ios-app' | 'none';
}

export interface FakeBrowserPush {
  /** Changes the permission, as the device's settings do. */
  permit(permission: NotificationPermission): Promise<void>;
  /** Loses the subscription without a word, as the phone in the spike did. */
  lose(): Promise<void>;
  /** Whether subscribing is refused (NotAllowedError) from now on. */
  refuse(on: boolean): Promise<void>;
  /** The endpoint subscribed now, or null. */
  endpoint(): Promise<string | null>;
  /** How many subscriptions the browser has made. */
  made(): Promise<number>;
  /** How often the app has asked for the permission. */
  asked(): Promise<number>;
  /** Shows these on the device, as the service worker does with a push. */
  deliver(
    ...data: { id: string; core?: string; source?: NotificationSource; approval?: string }[]
  ): Promise<void>;
  /** The IDs of those the device still shows. */
  delivered(): Promise<string[]>;
}

export async function fakePush(page: Page, opts: FakePushOptions = {}): Promise<FakeBrowserPush> {
  await page.addInitScript(
    ({ permission, answer, browser }) => {
      const get = (name: string) => sessionStorage.getItem(`fake-push.${name}`);
      const set = (name: string, value: string) =>
        sessionStorage.setItem(`fake-push.${name}`, value);
      const define = (on: object, name: string, value: unknown) =>
        Object.defineProperty(on, name, { value, configurable: true, writable: true });

      if (browser !== 'desktop' && browser !== 'none') {
        define(navigator, 'standalone', browser === 'ios-app');
        define(navigator, 'maxTouchPoints', 5);
      }
      if (browser === 'ios-tab' || browser === 'none') {
        Reflect.deleteProperty(window, 'PushManager');
        Reflect.deleteProperty(window, 'Notification');
        return;
      }
      if (get('permission') === null) set('permission', permission);

      const subscription = () => {
        const endpoint = get('endpoint');
        if (!endpoint) return null;
        const key = Uint8Array.from(JSON.parse(get('key')!) as number[]);
        return {
          endpoint,
          options: { userVisibleOnly: true, applicationServerKey: key.buffer },
          toJSON: () => ({
            endpoint,
            expirationTime: null,
            keys: { auth: 'YXV0aA', p256dh: 'BA' },
          }),
          unsubscribe: () => {
            set('endpoint', '');
            return Promise.resolve(true);
          },
        };
      };
      const pushManager = {
        getSubscription: () => Promise.resolve(subscription()),
        subscribe: (options: { applicationServerKey: Uint8Array }) => {
          if (get('permission') !== 'granted' || get('refuse') === '1') {
            return Promise.reject(new DOMException('Not allowed', 'NotAllowedError'));
          }
          const made = Number(get('made') ?? 0) + 1;
          set('made', String(made));
          set('key', JSON.stringify([...options.applicationServerKey]));
          set('endpoint', `https://push.example.com/${made}`);
          return Promise.resolve(subscription());
        },
      };
      define(window, 'PushManager', class PushManager {});
      define(
        window,
        'Notification',
        class Notification {
          static get permission() {
            return get('permission');
          }
          static requestPermission() {
            set('asked', String(Number(get('asked') ?? 0) + 1));
            // As a browser does, it asks only while nothing is decided.
            if (get('permission') === 'default') set('permission', answer);
            return Promise.resolve(get('permission'));
          }
        },
      );
      const delivered = () =>
        JSON.parse(get('delivered') ?? '[]') as { id: string; approval?: string }[];
      const registration = {
        pushManager,
        // It handles pushes, and says so.
        active: {
          state: 'activated',
          postMessage: (_: unknown, [port]: MessagePort[]) => port.postMessage({ build: '1' }),
        },
        getNotifications: () =>
          Promise.resolve(
            delivered().map((data) => ({
              data,
              close: () =>
                set('delivered', JSON.stringify(delivered().filter((d) => d.id !== data.id))),
            })),
          ),
      };
      define(navigator.serviceWorker, 'ready', Promise.resolve(registration));
      define(navigator.serviceWorker, 'getRegistration', () => Promise.resolve(registration));
    },
    {
      permission: opts.permission ?? 'default',
      answer: opts.answer ?? 'granted',
      browser: opts.browser ?? 'desktop',
    },
  );
  const set = (name: string, value: string) =>
    page.evaluate(([n, v]) => sessionStorage.setItem(`fake-push.${n}`, v), [name, value]);
  const get = (name: string) =>
    page.evaluate((n) => sessionStorage.getItem(`fake-push.${n}`), name);
  return {
    permit: (permission) => set('permission', permission),
    lose: () => set('endpoint', ''),
    refuse: (on) => set('refuse', on ? '1' : ''),
    endpoint: async () => (await get('endpoint')) || null,
    made: async () => Number(await get('made')),
    asked: async () => Number(await get('asked')),
    deliver: (...data) => set('delivered', JSON.stringify(data)),
    delivered: async () =>
      (JSON.parse((await get('delivered')) ?? '[]') as { id: string }[]).map((d) => d.id),
  };
}

/** Keeps these pushes on the device, as its service worker keeps them. */
export async function keepPushes(page: Page, pushes: object[]) {
  await put(
    page,
    'items',
    pushes.map((n) => [n]),
  );
}

/** Notes on the device that notifications are wanted there, as turning them on does. */
export async function wantPushes(page: Page) {
  await put(page, 'flags', [[true, 'wanted']]);
}

/** Puts each value, with its key if it has one apart, in the store the app keeps on the device. */
async function put(page: Page, store: 'items' | 'flags', entries: [unknown, string?][]) {
  await page.evaluate(
    ([name, all]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('nearhost-notifications', 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore('items', { keyPath: 'id' });
          open.result.createObjectStore('flags');
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(name, 'readwrite');
          for (const [value, key] of all) tx.objectStore(name).put(value, key);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    [store, entries] as const,
  );
}

/** Stands in for the badge on the app's icon; gives what it was set to, one by one, 0 for cleared. */
export async function watchBadge(page: Page) {
  await page.addInitScript(() => {
    const badges = ((window as unknown as { badges: number[] }).badges = [] as number[]);
    const define = (name: string, value: unknown) =>
      Object.defineProperty(navigator, name, { value, configurable: true });
    define('setAppBadge', (n: number) => Promise.resolve(void badges.push(n)));
    define('clearAppBadge', () => Promise.resolve(void badges.push(0)));
  });
  return () => page.evaluate(() => (window as unknown as { badges: number[] }).badges);
}

/**
 * Notes each time the app leaves for an address outside it, instead of going there, with the app's
 * own address at that moment; kept through reloads.
 */
export async function watchLeaving(page: Page) {
  await page.addInitScript(() => {
    window.nearhostLeave = (to) => {
      const all = JSON.parse(sessionStorage.getItem('left') ?? '[]') as object[];
      all.push({ to, from: location.pathname + location.search });
      sessionStorage.setItem('left', JSON.stringify(all));
    };
  });
  return () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem('left') ?? '[]') as { to: string; from: string }[],
    );
}
