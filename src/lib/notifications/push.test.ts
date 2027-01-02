import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '#lib/api/client.js';
import { FakeEventSource, fakeFetch, json, problem, session, state } from '#lib/api/testing.js';
import type { PushInfo, PushSettings } from '#lib/api/types.js';
import { rereads } from '#lib/reread.js';
import { notificationsOffered } from '#lib/settings.js';
import { appState, signOut, startState } from '#lib/state.svelte.js';
import { parsePush } from './payload.js';
import { pushWorker } from './push-worker.js';
import * as store from './stored.js';
import { allStored, flags, keep, setFlags } from './stored.js';
import {
  changeSettings,
  checkPush,
  confirmPush,
  declinePush,
  failureText,
  forgetPush,
  push,
  hasPushSettings,
  isPushOld,
  pushSettings,
  pushThrough,
  pushWanted,
  testPush,
  tryAgain,
  turnOff,
  turnOn,
} from './push.svelte.js';

const key = new Uint8Array([4, 250, 255, 1, 2]);
const publicKey = 'BPr_AQI';
const info = (over: Partial<PushInfo> = {}): PushInfo => ({
  available: true,
  publicKey,
  endpoint: '',
  settings: { off: [], muted: [] },
  events: [],
  ...over,
});

class Subscription {
  unsubscribe = vi.fn(() => {
    browser.subscription = undefined;
    return Promise.resolve(true);
  });
  options: { applicationServerKey: ArrayBuffer | null };
  constructor(
    readonly endpoint: string,
    made: Uint8Array | null = key,
  ) {
    this.options = { applicationServerKey: made && (made.slice().buffer as ArrayBuffer) };
  }
  toJSON() {
    return { endpoint: this.endpoint, expirationTime: null, keys: { auth: 'au', p256dh: 'dh' } };
  }
}

// The browser's side: its permission, what the prompt answers, and its one subscription.
const browser = {
  permission: 'default' as NotificationPermission,
  subscription: undefined as Subscription | undefined,
  requestPermission: vi.fn<() => Promise<NotificationPermission>>(),
  subscribe: vi.fn<(o: PushSubscriptionOptionsInit) => Promise<Subscription>>(),
};
// The worker in charge, which handles pushes and says so.
const worker = {
  state: 'activated',
  addEventListener: () => {},
  postMessage: (_: unknown, [port]: MessagePort[]) => port.postMessage({ build: '1' }),
};
const sent = { endpoint: 'https://push.example.com/new', auth: 'au', p256dh: 'dh' };

vi.mock('./stored.js', { spy: true });
vi.mock('./push-worker.js', { spy: true });

let core: ReturnType<typeof fakeFetch>;
let stop: () => void;

function device(nav: Record<string, unknown> = {}, has = true) {
  const registration = {
    active: worker,
    pushManager: {
      getSubscription: () => Promise.resolve(browser.subscription ?? null),
      subscribe: browser.subscribe,
    },
  };
  vi.stubGlobal('navigator', {
    maxTouchPoints: 0,
    serviceWorker: { ready: Promise.resolve(registration) },
    ...nav,
  });
  if (!has) {
    vi.stubGlobal('PushManager', undefined);
    vi.stubGlobal('Notification', undefined);
    Reflect.deleteProperty(globalThis, 'PushManager');
    Reflect.deleteProperty(globalThis, 'Notification');
    return;
  }
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    get permission() {
      return browser.permission;
    },
    requestPermission: browser.requestPermission,
  });
}

const writes = () =>
  core.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
const bodies = () =>
  core.calls
    .filter((c) => c.method === 'PUT')
    .map((c) => JSON.parse(c.body ?? 'null') as typeof sent);
const done = () => new Response(null, { status: 204 });

beforeEach(async () => {
  await forgetPush();
  globalThis.indexedDB = new IDBFactory();
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  browser.permission = 'default';
  browser.subscription = undefined;
  browser.requestPermission.mockReset().mockImplementation(() => {
    browser.permission = 'granted';
    return Promise.resolve('granted');
  });
  browser.subscribe.mockReset().mockImplementation(() => {
    browser.subscription = new Subscription(sent.endpoint);
    return Promise.resolve(browser.subscription);
  });
  device();
  core = fakeFetch();
  core.on('GET /api/v1/session', () => json(session()));
  core.on('GET /api/v1/state', () => json(state(1)));
  core.on('GET /api/v1/push', () => json(info()));
  core.on('PUT /api/v1/push/subscription', done);
  core.on('DELETE /api/v1/push/subscription', done);
  stop = startState(createClient({ fetch: core.fetch }), { EventSource: FakeEventSource });
});

afterEach(() => {
  vi.useRealTimers();
  stop();
  vi.unstubAllGlobals();
});

/** A device that had turned them on, with permission still granted. */
async function wasOn(subscription?: Subscription) {
  browser.permission = 'granted';
  browser.subscription = subscription;
  await setFlags({ wanted: true });
}

describe('the state at launch', () => {
  it('is loading until the core has said', () => {
    expect(push.state).toBe('loading');
  });

  it('is off when the core pushes and this device has not asked', async () => {
    await confirmPush();
    expect(push).toEqual({ state: 'off', error: '' });
    expect(writes()).toEqual([]);
  });

  it.each([404, 501])('is unsupported with an older core, which answers %d', async (status) => {
    core.on('GET /api/v1/push', () => problem(status, 'control.unimplemented'));
    await confirmPush();
    expect(push).toEqual({ state: 'unsupported', error: '' });
  });

  it('is not-paired when the core asks for a paired device', async () => {
    core.on('GET /api/v1/push', () => problem(409, 'notify.device-needed'));
    await confirmPush();
    expect(push).toEqual({ state: 'not-paired', error: '' });
  });

  it('is not-networked when the core pushes nothing', async () => {
    core.on('GET /api/v1/push', () => json(info({ available: false })));
    await confirmPush();
    expect(push.state).toBe('not-networked');
  });

  it('is unsupported in a desktop browser without push', async () => {
    device({}, false);
    await confirmPush();
    expect(push.state).toBe('unsupported');
  });

  it.each([
    ['an iPhone', 'iPhone'],
    ['an iPad that says it is a Mac', 'MacIntel'],
  ])('needs the Home Screen in a tab on %s', async (_, platform) => {
    device({ platform, standalone: false, maxTouchPoints: 5 }, false);
    await confirmPush();
    expect(push.state).toBe('needs-home-screen');
  });

  it('is unsupported on the Home Screen of an iOS too old for push', async () => {
    device({ standalone: true, maxTouchPoints: 5 }, false);
    await confirmPush();
    expect(push.state).toBe('unsupported');
  });

  it('is denied when notifications are blocked and were never on', async () => {
    browser.permission = 'denied';
    await confirmPush();
    expect(push.state).toBe('denied');
  });

  it.each(['denied', 'default'] as const)(
    'is stopped when they were on and the permission is now %s',
    async (permission) => {
      await wasOn();
      browser.permission = permission;
      await confirmPush();
      expect(push.state).toBe('stopped');
      expect(writes()).toEqual([]);
    },
  );

  it('keeps its state and says why when the core fails, and reads again next time', async () => {
    core.on('GET /api/v1/push', () => problem(500, 'control.internal', 'Broken'));
    await confirmPush();
    expect(push.state).toBe('loading');
    expect(push.error).toContain('Broken');
    core.on('GET /api/v1/push', () => json(info()));
    await confirmPush();
    expect(push).toEqual({ state: 'off', error: '' });
  });
});

describe('confirmPush for a device that wants them', () => {
  it('sends the subscription it has, which confirms it', async () => {
    const had = new Subscription('https://push.example.com/had');
    await wasOn(had);
    core.on('GET /api/v1/push', () => json(info({ endpoint: had.endpoint })));
    await confirmPush();
    expect(push).toEqual({ state: 'on', error: '' });
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(bodies()).toEqual([{ ...sent, endpoint: had.endpoint }]);
  });

  it('renews a lost subscription without a tap', async () => {
    await wasOn();
    await confirmPush();
    expect(push.state).toBe('on');
    expect(browser.requestPermission).not.toHaveBeenCalled();
    const options = browser.subscribe.mock.calls[0][0];
    expect(options.userVisibleOnly).toBe(true);
    expect([...(options.applicationServerKey as Uint8Array)]).toEqual([...key]);
    expect(bodies()).toEqual([sent]);
  });

  it('makes another when the core has none: this one may have been ended', async () => {
    const had = new Subscription('https://push.example.com/had');
    await wasOn(had);
    await confirmPush();
    expect(had.unsubscribe).toHaveBeenCalledOnce();
    expect(bodies()).toEqual([sent]);
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('sends the one it has when the browser won’t end it', async () => {
    const had = new Subscription('https://push.example.com/had');
    had.unsubscribe.mockRejectedValue(new DOMException('no', 'AbortError'));
    await wasOn(had);
    // As a browser does while there is one with this key.
    browser.subscribe.mockResolvedValue(had);
    await confirmPush();
    expect(bodies()).toEqual([{ ...sent, endpoint: had.endpoint }]);
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('is stopped when the browser refuses to subscribe, and tries again next time', async () => {
    await wasOn();
    browser.subscribe.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await confirmPush();
    expect(push.state).toBe('stopped');
    expect(writes()).toEqual([]);
    await confirmPush();
    expect(push.state).toBe('on');
  });

  it("replaces a subscription made with another core's key", async () => {
    const other = new Subscription('https://push.example.com/other', new Uint8Array([4, 9]));
    await wasOn(other);
    await confirmPush();
    expect(other.unsubscribe).toHaveBeenCalledOnce();
    expect(browser.subscribe).toHaveBeenCalledOnce();
    expect(other.unsubscribe.mock.invocationCallOrder[0]).toBeLessThan(
      browser.subscribe.mock.invocationCallOrder[0],
    );
    expect(bodies()).toEqual([sent]);
  });

  it('keeps a subscription whose key the browser does not tell', async () => {
    const had = new Subscription('https://push.example.com/had', null);
    await wasOn(had);
    core.on('GET /api/v1/push', () => json(info({ endpoint: had.endpoint })));
    await confirmPush();
    expect(had.unsubscribe).not.toHaveBeenCalled();
    expect(push.state).toBe('on');
  });

  it('stays on when the core has this subscription and only confirming it failed', async () => {
    const had = new Subscription('https://push.example.com/had');
    await wasOn(had);
    core.on('GET /api/v1/push', () => json(info({ endpoint: had.endpoint })));
    core.on('PUT /api/v1/push/subscription', () => {
      throw new TypeError('Failed to fetch');
    });
    await confirmPush();
    expect(push.state).toBe('on');
    expect(push.error).toContain("Can't reach leto");
    core.on('PUT /api/v1/push/subscription', done);
    await confirmPush();
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('is off, not stopped, while the core has not taken a renewed one', async () => {
    await wasOn();
    core.on('GET /api/v1/push', () => json(info({ endpoint: 'https://push.example.com/lost' })));
    core.on('PUT /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    await confirmPush();
    expect(push.state).toBe('off');
    expect(push.error).toContain('Broken');
    expect((await flags()).wanted).toBe(true);
  });
});

describe('confirmPush for a device whose storage was lost', () => {
  const still = (endpoint = 'https://push.example.com/had') =>
    core.on('GET /api/v1/push', () => json(info({ endpoint })));

  it('goes by the core, which still pushes here: wanted, and renewed', async () => {
    browser.permission = 'granted';
    still();
    await confirmPush();
    expect(writes()).toEqual(['PUT /api/v1/push/subscription']);
    expect(bodies()).toEqual([sent]);
    expect(push).toEqual({ state: 'on', error: '' });
    expect(pushWanted()).toBe(true);
    expect(await flags()).toEqual({ wanted: true, opens: 'direct' });
  });

  it('is stopped when the permission is lost too', async () => {
    still();
    await confirmPush();
    expect(push.state).toBe('stopped');
    expect(writes()).toEqual([]);
  });

  it('is off as a new device, which the core has no endpoint for', async () => {
    browser.permission = 'granted';
    await confirmPush();
    expect(push.state).toBe('off');
    expect((await flags()).wanted).toBeUndefined();
    expect(writes()).toEqual([]);
  });
});

describe('turnOn', () => {
  it('asks for permission before anything else, then subscribes and tells the core', async () => {
    await confirmPush();
    const turning = turnOn();
    // Still in the tap: nothing has been awaited.
    expect(browser.requestPermission).toHaveBeenCalledOnce();
    await turning;
    expect(push).toEqual({ state: 'on', error: '' });
    expect(bodies()).toEqual([sent]);
    expect(await flags()).toEqual({ wanted: true, opens: 'direct' });
    expect(notificationsOffered()).toBe(true);
  });

  it('makes another subscription when the core has none', async () => {
    const had = new Subscription('https://push.example.com/had');
    browser.subscription = had;
    await confirmPush();
    await turnOn();
    expect(had.unsubscribe).toHaveBeenCalledOnce();
    expect(bodies()).toEqual([sent]);
  });

  it('asks for nothing before the core has given its key', async () => {
    await turnOn();
    expect(browser.requestPermission).not.toHaveBeenCalled();
  });

  it.each([
    [{ standalone: true, maxTouchPoints: 5 }, 'safari'],
    [{ standalone: true, maxTouchPoints: 5, platform: 'MacIntel' }, 'safari'],
    [{ standalone: false, maxTouchPoints: 0 }, 'direct'],
    [{ maxTouchPoints: 10 }, 'direct'],
  ])('on %j opens links: %s', async (nav, opens) => {
    device(nav);
    await confirmPush();
    await turnOn();
    expect((await flags()).opens).toBe(opens);
  });

  it('is denied when the person refuses', async () => {
    browser.requestPermission.mockResolvedValue('denied');
    await confirmPush();
    await turnOn();
    expect(push.state).toBe('denied');
    expect((await flags()).wanted).toBeUndefined();
  });

  it('stays off when the prompt is dismissed', async () => {
    browser.requestPermission.mockResolvedValue('default');
    await confirmPush();
    await turnOn();
    expect(push).toEqual({ state: 'off', error: '' });
  });

  it('says they are blocked when turned on again from stopped', async () => {
    await wasOn();
    browser.permission = 'denied';
    browser.requestPermission.mockResolvedValue('denied');
    await confirmPush();
    await turnOn();
    expect(push).toEqual({
      state: 'stopped',
      error: "Notifications are blocked for Nearhost in this device's settings.",
    });
  });

  it('stays off and says why when the browser cannot subscribe', async () => {
    browser.subscribe.mockRejectedValue(new DOMException('No push service', 'AbortError'));
    await confirmPush();
    await turnOn();
    expect(push.state).toBe('off');
    expect(push.error).toContain('No push service');
    expect((await flags()).wanted).toBeUndefined();
  });

  it('says why when the core cannot be told, and finishes next time live', async () => {
    await confirmPush();
    core.on('PUT /api/v1/push/subscription', () => {
      throw new TypeError('Failed to fetch');
    });
    await turnOn();
    expect(push.state).toBe('off');
    expect(push.error).toContain("Can't reach leto");
    expect(notificationsOffered()).toBe(false);
    core.on('PUT /api/v1/push/subscription', done);
    await confirmPush();
    expect(push).toEqual({ state: 'on', error: '' });
    expect(notificationsOffered()).toBe(true);
  });

  it('uses the key the core gave last, not the one at the tap', async () => {
    await confirmPush();
    let allow!: (p: NotificationPermission) => void;
    browser.requestPermission.mockReturnValue(new Promise((r) => (allow = r)));
    const turning = turnOn();
    core.on('GET /api/v1/push', () => json(info({ publicKey: 'BAk' })));
    await confirmPush();
    browser.permission = 'granted';
    allow('granted');
    await turning;
    const { applicationServerKey } = browser.subscribe.mock.calls[0][0];
    expect([...(applicationServerKey as Uint8Array)]).toEqual([4, 9]);
  });

  it.each([
    ['rejects', () => Promise.reject(new TypeError('Not now, says the browser'))],
    [
      'throws',
      () => {
        throw new TypeError('Not now, says the browser');
      },
    ],
  ])('says why when asking for the permission %s', async (_, ask) => {
    browser.requestPermission.mockImplementation(ask);
    await confirmPush();
    await expect(turnOn()).resolves.toBeUndefined();
    expect(push.state).toBe('off');
    expect(push.error).toContain('Not now, says the browser');
  });
});

describe('without a worker that handles pushes', () => {
  const none = () => vi.mocked(pushWorker).mockRejectedValueOnce(new Error('Close the app.'));

  it('turning on asks for the permission, subscribes to nothing, and is finished next time', async () => {
    await confirmPush();
    none();
    const turning = turnOn();
    expect(browser.requestPermission).toHaveBeenCalledOnce();
    await turning;
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    expect(push).toEqual({
      state: 'off',
      error: "Couldn't turn on notifications: Close the app.",
    });
    await confirmPush();
    expect(push).toEqual({ state: 'on', error: '' });
    expect(bodies()).toEqual([sent]);
  });

  it('says so at a launch, and keeps what the browser and the core have', async () => {
    const had = new Subscription('https://push.example.com/had');
    await wasOn(had);
    core.on('GET /api/v1/push', () => json(info({ endpoint: had.endpoint })));
    none();
    await confirmPush();
    expect(push).toEqual({
      state: 'off',
      error: "Couldn't check notifications: Close the app.",
    });
    expect(had.unsubscribe).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    await confirmPush();
    expect(push).toEqual({ state: 'on', error: '' });
    // Once on, one that is slow to answer changes nothing but what is said.
    none();
    await confirmPush();
    expect(push.state).toBe('on');
  });
});

describe('declinePush', () => {
  it('sends nothing when they were never wanted', async () => {
    await confirmPush();
    await declinePush();
    expect(writes()).toEqual([]);
  });

  it.each([false, true])(
    'stops a turn on that the core missed from finishing later (unsubscribing fails: %s)',
    async (fails) => {
      const away = () => {
        throw new TypeError('Failed to fetch');
      };
      core.on('PUT /api/v1/push/subscription', away);
      core.on('DELETE /api/v1/push/subscription', away);
      await confirmPush();
      await turnOn();
      if (fails) browser.subscription!.unsubscribe.mockRejectedValue(new Error('no'));
      await declinePush();
      expect((await flags()).wanted).toBe(false);
      core.on('PUT /api/v1/push/subscription', done);
      await confirmPush();
      expect(push.state).toBe('off');
    },
  );
});

describe('what the person chose', () => {
  it.each([
    ['turned off', turnOff],
    ['Not now', declinePush],
  ])('is kept in the tap, before what is under way: %s', async (_, choose) => {
    core.on('PUT /api/v1/push/subscription', () => problem(500, 'x'));
    await confirmPush();
    await turnOn();
    expect((await flags()).wanted).toBe(true);
    let answer!: (r: Response) => void;
    core.on('GET /api/v1/push', () => new Promise((r) => (answer = r)));
    const confirming = confirmPush();
    await vi.waitFor(() => expect(answer).toBeDefined());
    const choosing = choose();
    await vi.waitFor(async () => expect((await flags()).wanted).toBe(false));
    core.on('GET /api/v1/push', () => json(info()));
    answer(json(info()));
    await Promise.all([confirming, choosing]);
    expect(writes().at(-1)).toBe('DELETE /api/v1/push/subscription');
    expect(browser.subscription).toBeUndefined();
    expect(push).toEqual({ state: 'off', error: '' });
  });
});

describe('turnOff', () => {
  beforeEach(async () => {
    await confirmPush();
    await turnOn();
  });

  it('unsubscribes, tells the core and is no longer wanted', async () => {
    const had = browser.subscription!;
    await turnOff();
    expect(had.unsubscribe).toHaveBeenCalledOnce();
    expect(writes().at(-1)).toBe('DELETE /api/v1/push/subscription');
    expect((await flags()).wanted).toBe(false);
    expect(push).toEqual({ state: 'off', error: '' });
    await confirmPush();
    expect(browser.subscribe).toHaveBeenCalledOnce();
  });

  it('is off with the browser unsubscribed, and says the core was not told', async () => {
    core.on('DELETE /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    await turnOff();
    expect(push.state).toBe('off');
    expect(push.error).toContain('Broken');
  });

  it('stays on when neither could be done', async () => {
    core.on('DELETE /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    browser.subscription!.unsubscribe.mockRejectedValue(new DOMException('no', 'AbortError'));
    await turnOff();
    expect(push.state).toBe('on');
    expect(push.error).toContain('Broken');
    expect((await flags()).wanted).toBe(true);
  });
});

describe('a step that never settles', () => {
  const never = () => new Promise<never>(() => {});
  const registration = () => navigator.serviceWorker.ready;

  /** Runs what hangs until its limit, then a confirmation, which must still get its turn. */
  async function hangs(run: () => Promise<void>, mend: () => void) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const hung = run();
    // Until the step is waited for, then past its limit.
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    const next = confirmPush();
    mend();
    await vi.advanceTimersByTimeAsync(30_000);
    vi.useRealTimers();
    await hung;
    const { state, error } = push;
    await next;
    return { state, error };
  }

  it('storage, reading at launch', async () => {
    vi.mocked(store.flags).mockImplementationOnce(never);
    await hangs(confirmPush, () => {});
    expect(push).toEqual({ state: 'off', error: '' });
  });

  it('storage, writing in turnOn', async () => {
    await confirmPush();
    vi.mocked(store.setFlags).mockImplementationOnce(never);
    const hung = await hangs(turnOn, () => {});
    expect(hung.error).toContain("storage didn't answer");
    expect(core.count('GET /api/v1/push')).toBe(2);
    expect(push.state).toBe('off');
  });

  it('storage, writing in turnOff', async () => {
    await confirmPush();
    await turnOn();
    // In the tap, and in its turn.
    vi.mocked(store.setFlags).mockImplementationOnce(never).mockImplementationOnce(never);
    await hangs(turnOff, () => {});
    expect(push.state).toBe('on');
  });

  it('the service worker, which is an error and not stopped', async () => {
    await wasOn();
    const ready = registration();
    device({ serviceWorker: { ready: never() } });
    const hung = await hangs(confirmPush, () => device({ serviceWorker: { ready } }));
    // What it says needs the person, so it must be seen.
    expect(hung.state).toBe('off');
    expect(hung.error).toContain("isn't fully installed yet");
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('subscribing', async () => {
    await wasOn();
    browser.subscribe.mockImplementationOnce(never);
    const hung = await hangs(confirmPush, () => {});
    expect(hung.state).toBe('off');
    expect(hung.error).toContain("didn't answer");
    expect(push).toEqual({ state: 'on', error: '' });
  });
});

describe('what only failed for now', () => {
  it.each(['getSubscription', 'ready'])('is an error, not stopped: %s', async (step) => {
    const had = 'https://push.example.com/had';
    await wasOn(new Subscription(had));
    core.on('GET /api/v1/push', () => json(info({ endpoint: had })));
    await confirmPush();
    const failing = () => Promise.reject(new DOMException('Busy', 'AbortError'));
    const ready = navigator.serviceWorker.ready;
    device({
      serviceWorker: {
        get ready() {
          return step === 'ready'
            ? failing()
            : Promise.resolve({ active: worker, pushManager: { getSubscription: failing } });
        },
      },
    });
    await confirmPush();
    expect(push.state).toBe('on');
    expect(push.error).toContain('Busy');
    device({ serviceWorker: { ready } });
    await confirmPush();
    expect(push).toEqual({ state: 'on', error: '' });
  });
});

describe('a subscription that the core has lost', () => {
  it('is not on while the browser can’t make another: nothing is delivered', async () => {
    await wasOn();
    await confirmPush();
    expect(push.state).toBe('on');
    browser.subscribe.mockRejectedValueOnce(new DOMException('Busy', 'AbortError'));
    await confirmPush();
    expect(push.state).toBe('off');
    expect(push.error).toContain('Busy');
  });
});

describe('on a core that joined another', () => {
  const through = (over: Partial<PushInfo> = {}) =>
    core.on('GET /api/v1/push', () => json(info({ through: 'leto', ...over })));
  /** The core as it is with this: it refuses a subscription that doesn't say anyway. */
  const joined = () => {
    let chosen = false;
    core.on('GET /api/v1/push', () =>
      json(info(chosen ? { endpoint: sent.endpoint } : { through: 'leto' })),
    );
    core.on('PUT /api/v1/push/subscription', (call) => {
      chosen ||= (JSON.parse(call.body ?? '{}') as { anyway?: boolean }).anyway === true;
      return chosen ? done() : problem(409, 'notify.through-link');
    });
    core.on('DELETE /api/v1/push/subscription', () => {
      chosen = false;
      return done();
    });
  };

  it.each(['was subscribed', 'never was'])(
    'says so on a device that %s, and sends none',
    async (had) => {
      if (had === 'was subscribed') await wasOn(new Subscription('https://push.example.com/old'));
      through();
      await confirmPush();
      expect(push).toEqual({ state: 'through', error: '' });
      expect(pushThrough()).toBe('leto');
      // As it comes back to the app.
      await confirmPush();
      expect(push.state).toBe('through');
      expect(writes()).toEqual([]);
      expect(browser.subscribe).not.toHaveBeenCalled();
      expect(browser.requestPermission).not.toHaveBeenCalled();
      expect(pushWanted()).toBe(false);
      expect(hasPushSettings()).toBe(false);
    },
  );

  it('says so in a tab on iOS, rather than to add this app to the Home Screen', async () => {
    device({ standalone: false, maxTouchPoints: 5 }, false);
    through();
    await confirmPush();
    expect(push.state).toBe('through');
  });

  it('says nothing in a browser that has no push', async () => {
    device({}, false);
    through();
    await confirmPush();
    expect(push.state).toBe('unsupported');
  });

  it('becomes so while the app is open, as the core joins', async () => {
    await wasOn(new Subscription(sent.endpoint));
    core.on('GET /api/v1/push', () => json(info({ endpoint: sent.endpoint })));
    await confirmPush();
    expect(push.state).toBe('on');
    const before = writes().length;
    through();
    await confirmPush();
    expect(push.state).toBe('through');
    expect(writes()).toHaveLength(before);
  });

  it('turns on here too from the tap, asking for the permission in it', async () => {
    joined();
    await confirmPush();
    const turning = turnOn();
    expect(browser.requestPermission).toHaveBeenCalledOnce();
    await turning;
    expect(push).toEqual({ state: 'on', error: '' });
    expect(bodies()).toEqual([{ ...sent, anyway: true }]);
    expect(pushWanted()).toBe(true);
  });

  it('renews as usual after that, without choosing again', async () => {
    joined();
    await confirmPush();
    await turnOn();
    await confirmPush();
    expect(push.state).toBe('on');
    // The core remembers the choice, and ends it as it joins: a renewal mustn't make it anew.
    expect(bodies()).toEqual([{ ...sent, anyway: true }, sent]);
  });

  it('comes through the other one again once turned off here', async () => {
    joined();
    await confirmPush();
    await turnOn();
    // By the end of the turning off, so that what was tapped is known to be gone.
    await turnOff();
    expect(push.state).toBe('through');
    expect(pushThrough()).toBe('leto');
  });

  it('goes by an unlink, not by what was asked before it and is answered after', async () => {
    joined();
    await confirmPush();
    await turnOn();
    let late!: (r: Response) => void;
    core.on('GET /api/v1/push', () => new Promise((r) => (late = r)));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const turning = turnOff();
    await vi.waitFor(() => expect(late).toBeDefined());
    await vi.advanceTimersByTimeAsync(5000);
    await turning;
    expect(push.state).toBe('off');
    core.on('GET /api/v1/push', () => json(info()));
    await checkPush();
    late(json(info({ through: 'leto' })));
    await vi.advanceTimersByTimeAsync(10);
    expect(push.state).toBe('off');
    expect(pushThrough()).toBe('');
  });

  it('never says anyway where the person wasn’t told', async () => {
    await confirmPush();
    expect(push.state).toBe('off');
    joined();
    await turnOn();
    expect(push).toEqual({ state: 'through', error: '' });
    expect(bodies()).toEqual([sent]);
    await vi.waitFor(() => expect(pushThrough()).toBe('leto'));
  });

  it('turns on here with the key the core has now, also when only a refusal told of it', async () => {
    await confirmPush();
    joined();
    // Joining changed it.
    core.on('GET /api/v1/push', () => json(info({ through: 'leto', publicKey: 'BAkJ' })));
    await turnOn();
    await vi.waitFor(() => expect(pushThrough()).toBe('leto'));
    await turnOn();
    expect(push.state).toBe('on');
    const made = browser.subscribe.mock.lastCall![0].applicationServerKey as Uint8Array;
    expect([...made]).toEqual([4, 9, 9]);
  });

  it('goes by the refusal of a renewal, which is not one of an unpaired browser', async () => {
    await wasOn(new Subscription(sent.endpoint));
    core.on('GET /api/v1/push', () => json(info({ endpoint: sent.endpoint })));
    core.on('PUT /api/v1/push/subscription', () => problem(409, 'notify.through-link'));
    await confirmPush();
    expect(push).toEqual({ state: 'through', error: '' });
    expect(pushWanted()).toBe(false);
  });

  it('keeps saying so, and why, when turning on here fails', async () => {
    joined();
    core.on('PUT /api/v1/push/subscription', () => problem(500, 'x', 'The disk is full'));
    await confirmPush();
    await turnOn();
    expect(push.state).toBe('through');
    expect(push.error).toContain("Couldn't turn on notifications");
    await tryAgain();
    expect(bodies().at(-1)).toMatchObject({ anyway: true });
  });

  it.each([
    ['renews one that had them on', true, 'on'],
    ['makes one that never had them the usual offer', undefined, 'off'],
  ])('%s once the core is unlinked', async (_, wanted, state) => {
    if (wanted) await wasOn();
    through();
    await confirmPush();
    core.on('GET /api/v1/push', () => json(info()));
    await confirmPush();
    expect(push.state).toBe(state);
    expect(bodies()).toEqual(wanted ? [sent] : []);
  });
});

describe('checkPush, as the core may have been linked or unlinked', () => {
  const answers = (over: Partial<PushInfo>) => core.on('GET /api/v1/push', () => json(info(over)));
  const on = { endpoint: sent.endpoint };
  const reads = () => core.count('GET /api/v1/push');

  it('notices a join while they are on', async () => {
    await wasOn(new Subscription(sent.endpoint));
    answers(on);
    await confirmPush();
    answers({ through: 'leto' });
    expect(await checkPush()).toBe(true);
    expect(push).toEqual({ state: 'through', error: '' });
    expect(pushThrough()).toBe('leto');
  });

  it('notices an unlink, and that another is the first now', async () => {
    await wasOn();
    answers({ through: 'leto' });
    await confirmPush();
    answers({ through: 'apollo' });
    await checkPush();
    expect(pushThrough()).toBe('apollo');
    answers({});
    await checkPush();
    expect(push).toEqual({ state: 'on', error: '' });
    expect(bodies()).toEqual([sent]);
  });

  it('subscribes by itself when the other machine has ended the link, where they were wanted', async () => {
    await wasOn();
    answers({ through: 'leto' });
    await confirmPush();
    expect(push.state).toBe('through');
    // This core hasn't been unlinked, and says of the other only that it pushes no more.
    answers({ through: '' });
    expect(await checkPush()).toBe(true);
    expect(push).toEqual({ state: 'on', error: '' });
    expect(bodies()).toEqual([sent]);
  });

  it('only offers them then where they weren’t wanted', async () => {
    answers({ through: 'leto' });
    await confirmPush();
    answers({ through: '' });
    await checkPush();
    expect(push).toEqual({ state: 'off', error: '' });
    expect(writes()).toEqual([]);
  });

  it('notices an unlink after a refusal whose machine was never learnt', async () => {
    await confirmPush();
    core.on('PUT /api/v1/push/subscription', () => problem(409, 'notify.through-link'));
    await turnOn();
    expect(push.state).toBe('through');
    core.on('PUT /api/v1/push/subscription', done);
    await checkPush();
    expect(push.state).toBe('on');
  });

  it.each<[string, boolean, Partial<PushInfo>]>([
    ['on', true, on],
    ['off', false, {}],
    ['through', true, { through: 'leto' }],
    ['not-networked', false, { available: false }],
  ])('reads once and does nothing more when nothing changed: %s', async (state, had, over) => {
    if (had) await wasOn(new Subscription(sent.endpoint));
    answers(over);
    await confirmPush();
    expect(push.state).toBe(state);
    const before = { reads: reads(), writes: writes().length };
    push.error = 'as it was';
    expect(await checkPush()).toBe(true);
    expect(reads()).toBe(before.reads + 1);
    expect(writes()).toHaveLength(before.writes);
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(push).toEqual({ state, error: 'as it was' });
  });

  it('does nothing more where they were turned on here too', async () => {
    answers({ through: 'leto' });
    await confirmPush();
    await turnOn();
    answers(on);
    const before = writes().length;
    await checkPush();
    expect(push.state).toBe('on');
    expect(writes()).toHaveLength(before);
  });

  it('asks a core without push nothing', async () => {
    core.on('GET /api/v1/push', () => problem(404, 'control.not-found'));
    await confirmPush();
    await checkPush();
    expect(reads()).toBe(1);
  });

  it('says that it failed to whoever asked, and nothing to the person', async () => {
    await confirmPush();
    core.on('GET /api/v1/push', () => problem(500, 'control.internal', 'Broken'));
    expect(await checkPush()).toBe(false);
    expect(push).toEqual({ state: 'off', error: '' });
  });

  it('confirms in full once the core answers, after a confirmation it gave no answer', async () => {
    await confirmPush();
    expect(isPushOld()).toBe(false);
    core.on('GET /api/v1/push', () => problem(500, 'control.internal', 'Broken'));
    await confirmPush();
    expect(push.error).toContain('Broken');
    expect(isPushOld()).toBe(true);
    answers({});
    await checkPush();
    expect(push).toEqual({ state: 'off', error: '' });
    expect(isPushOld()).toBe(false);
  });
});

describe('a confirmation that fails, after an unlink or as the stream attaches', () => {
  // What fake-indexeddb goes by, which the fake timers don't stop.
  const turn = setImmediate;
  const pass = async (ms: number) => {
    for (let i = 0; i < ms; i += 250) {
      await vi.advanceTimersByTimeAsync(250);
      for (let n = 0; n < 10; n++) await new Promise((resolve) => turn(resolve));
    }
  };
  const puts = () => bodies().length;
  const broken = () => problem(500, 'control.internal', 'Broken');

  /** What the core keeps, once it has answered the first subscriptions with these. */
  const answersPut = (...first: (() => Response)[]) => {
    const kept = { endpoint: '' };
    core.on('GET /api/v1/push', () => json(info(kept)));
    core.on('PUT /api/v1/push/subscription', (call) => {
      const fail = first.shift();
      if (fail) return fail();
      kept.endpoint = (JSON.parse(call.body ?? '{}') as typeof sent).endpoint;
      return done();
    });
    return kept;
  };
  /** A device that wants them, on a core that has just been unlinked, and what asks as it says so. */
  const unlinked = async (...first: (() => Response)[]) => {
    await wasOn();
    core.on('GET /api/v1/push', () => json(info({ through: 'leto' })));
    await confirmPush();
    expect(push.state).toBe('through');
    vi.useFakeTimers();
    appState.connection = 'live';
    return { kept: answersPut(...first), again: rereads(checkPush, () => true) };
  };
  /** Each subscription the browser made, and hasn't ended. */
  const alive = async () => {
    const all = await Promise.all(browser.subscribe.mock.results.map((r) => r.value));
    return (all as Subscription[]).filter((s) => s.unsubscribe.mock.calls.length === 0);
  };

  it.each([
    ['once', [broken]],
    [
      'three times',
      [broken, () => problem(429, 'x'), () => Promise.reject(new TypeError()) as never],
    ],
  ])('is tried again when the core fails %s', async (_, fails) => {
    const { kept, again } = await unlinked(...fails);
    again.ask();
    await pass(12_000);
    expect(push).toEqual({ state: 'on', error: '' });
    expect(puts()).toBe(fails.length + 1);
    expect(kept.endpoint).toBe(sent.endpoint);
    expect(await alive()).toHaveLength(1);
    await pass(30_000);
    expect(puts()).toBe(fails.length + 1);
  });

  it('is news at the next config, when nothing tried again meanwhile', async () => {
    const { kept } = await unlinked(broken);
    vi.useRealTimers();
    await checkPush();
    expect(push.state).toBe('off');
    await checkPush();
    expect(push.state).toBe('on');
    expect(kept.endpoint).toBe(sent.endpoint);
  });

  it('is tried again after one as the stream attached', async () => {
    await unlinked(broken);
    void confirmPush();
    await pass(2000);
    expect(push).toEqual({ state: 'on', error: '' });
    expect(puts()).toBe(2);
  });

  it('makes one subscription however often the core fails, ever less often', async () => {
    const at: number[] = [];
    const fail = () => {
      at.push(Date.now());
      return broken();
    };
    const { kept, again } = await unlinked(...Array.from({ length: 10 }, () => fail));
    let made = 0;
    browser.subscribe.mockImplementation(() => {
      browser.subscription = new Subscription(`https://push.example.com/${++made}`);
      return Promise.resolve(browser.subscription);
    });
    again.ask();
    await pass(1_320_000);
    expect(push).toEqual({ state: 'on', error: '' });
    expect(made).toBe(1);
    expect(new Set(bodies().map((b) => b.endpoint))).toEqual(
      new Set(['https://push.example.com/1']),
    );
    expect(kept.endpoint).toBe('https://push.example.com/1');
    const waits = at.slice(1).map((t, i) => Math.round((t - at[i]) / 1000));
    expect(waits).toEqual([1, 2, 5, 10, 30, 60, 300, 300, 300]);
  });

  it('makes another once the core has lost the one it took', async () => {
    const { kept, again } = await unlinked(broken);
    again.ask();
    await pass(3000);
    expect(browser.subscribe).toHaveBeenCalledOnce();
    kept.endpoint = '';
    again.ask();
    await pass(1000);
    expect(browser.subscribe).toHaveBeenCalledTimes(2);
  });

  it('is tried ever less often too when the core can’t even be asked', async () => {
    const { again } = await unlinked(broken);
    again.ask();
    await pass(500);
    const at: number[] = [];
    const answers = [
      broken,
      broken,
      () => new Response('{}', { status: 429, headers: { 'Retry-After': '60' } }),
    ];
    const reads = () => core.count('GET /api/v1/push');
    const before = reads();
    core.on('GET /api/v1/push', () => {
      at.push(Date.now());
      return answers.shift()?.() ?? json(info());
    });
    await pass(75_000);
    expect(reads() - before).toBe(4);
    expect(at.slice(1).map((t, i) => Math.round((t - at[i]) / 1000))).toEqual([2, 5, 60]);
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('has one next try, also when two fail together', async () => {
    const { again } = await unlinked(broken);
    again.ask();
    await pass(500);
    expect(puts()).toBe(1);
    // The next is asked for by a config, and under way as the one that was due begins to wait.
    let fail!: (r: Response) => void;
    core.on('PUT /api/v1/push/subscription', () => new Promise((r) => (fail = r)));
    again.ask(0);
    await pass(2000);
    expect(puts()).toBe(2);
    core.on('GET /api/v1/push', () => {
      core.on('GET /api/v1/push', () => json(info(sent)));
      return broken();
    });
    core.on('PUT /api/v1/push/subscription', done);
    fail(broken());
    await pass(250);
    const before = core.count('GET /api/v1/push');
    await pass(60_000);
    expect(push.state).toBe('on');
    expect(core.count('GET /api/v1/push')).toBe(before + 1);
  });

  it('is tried again at once at a config, without waiting for its turn', async () => {
    const { again } = await unlinked(broken, broken, broken, broken, broken);
    again.ask();
    await pass(20_000);
    expect(puts()).toBe(5);
    again.ask();
    await pass(1000);
    expect(push.state).toBe('on');
  });

  it.each([
    ['as long as it says', '20', 20_000],
    ['5 minutes at most', '9000', 300_000],
  ])('waits after a 429 %s', async (_, after, ms) => {
    const { again } = await unlinked(
      () => new Response('{}', { status: 429, headers: { 'Retry-After': after } }),
    );
    again.ask();
    await pass(ms - 1000);
    expect(puts()).toBe(1);
    await pass(2000);
    expect(push.state).toBe('on');
  });

  it('is tried again when the push service can’t be reached', async () => {
    const { again } = await unlinked();
    browser.subscribe.mockRejectedValueOnce(new DOMException('no', 'AbortError'));
    again.ask();
    await pass(500);
    expect(push.state).toBe('off');
    expect(push.error).toContain('no');
    await pass(2000);
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('ends a request that took too long, so that it can’t land after the next', async () => {
    const { kept, again } = await unlinked();
    const signals: (AbortSignal | undefined)[] = [];
    core.on('PUT /api/v1/push/subscription', (call) => {
      signals.push(call.signal);
      if (signals.length === 1) return new Promise(() => {});
      kept.endpoint = (JSON.parse(call.body ?? '{}') as typeof sent).endpoint;
      return done();
    });
    again.ask();
    await pass(29_000);
    expect(signals.map((s) => s?.aborted)).toEqual([false]);
    await pass(4000);
    expect(signals.map((s) => s?.aborted)).toEqual([true, false]);
    expect(push.state).toBe('on');
  });

  it.each(['turned off here', 'found at launch'])(
    'tells the core again that they are off: %s',
    async (how) => {
      await wasOn(new Subscription(sent.endpoint));
      let fails = 2;
      const kept = { endpoint: sent.endpoint };
      core.on('GET /api/v1/push', () => json(info(kept)));
      core.on('DELETE /api/v1/push/subscription', () => {
        if (fails-- > 0) return broken();
        kept.endpoint = '';
        return done();
      });
      await confirmPush();
      vi.useFakeTimers();
      appState.connection = 'live';
      if (how === 'turned off here') void turnOff();
      else {
        void setFlags({ wanted: false });
        void confirmPush();
      }
      await pass(500);
      expect(push.state).toBe('off');
      expect(push.error).toContain("Couldn't turn off notifications: Broken");
      await pass(4000);
      expect(push).toEqual({ state: 'off', error: '' });
      expect(kept.endpoint).toBe('');
      const before = core.calls.length;
      await pass(60_000);
      expect(core.calls.length).toBe(before);
    },
  );

  it.each<[string, () => Response, string]>([
    ['it comes through another', () => problem(409, 'notify.through-link'), 'through'],
    ['the browser isn’t paired', () => problem(409, 'notify.device-needed'), 'not-paired'],
    ['the core won’t take it', () => problem(400, 'control.bad-request'), 'off'],
    ['it is signed out', () => problem(401, 'proxy.not-signed-in'), 'loading'],
  ])('asks once where %s', async (_, refusal, state) => {
    const { again } = await unlinked(refusal, refusal, refusal);
    again.ask();
    await pass(30_000);
    expect(push.state).toBe(state);
    expect(puts()).toBe(1);
  });

  it('asks the browser once where it refuses, and not without the permission', async () => {
    const { again } = await unlinked();
    browser.subscribe.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    again.ask();
    await pass(30_000);
    expect(push.state).toBe('stopped');
    expect(browser.subscribe).toHaveBeenCalledOnce();
    browser.permission = 'denied';
    void confirmPush();
    await pass(3000);
    expect(push.state).toBe('stopped');
    expect(browser.subscribe).toHaveBeenCalledOnce();
  });

  it('doesn’t ask again and again for a worker that never comes', async () => {
    const { again } = await unlinked();
    const ready = vi.fn(() => new Promise<never>(() => {}));
    device({
      serviceWorker: {
        get ready() {
          return ready();
        },
      },
    });
    again.ask();
    await pass(120_000);
    expect(push.error).toContain("isn't fully installed yet");
    expect(ready).toHaveBeenCalledOnce();
  });

  it('leaves it to the next config or launch where the app has to be closed first', async () => {
    const { again } = await unlinked();
    vi.mocked(pushWorker).mockClear();
    vi.mocked(pushWorker).mockRejectedValueOnce(new Error('an older version is running'));
    again.ask();
    await pass(30_000);
    expect(pushWorker).toHaveBeenCalledOnce();
    expect(push.error).toContain('an older version is running');
    again.ask();
    await pass(1000);
    expect(push).toEqual({ state: 'on', error: '' });
  });
});

describe('one at a time', () => {
  it('makes one run of launches that come together, and another for one that comes later', async () => {
    let answer!: (r: Response) => void;
    core.on('GET /api/v1/push', () => new Promise((r) => (answer = r)));
    const first = [confirmPush(), confirmPush()];
    await vi.waitFor(() => expect(core.count('GET /api/v1/push')).toBe(1));
    // The first is under way, so what it read may be old: these make one more, after it.
    const later = [confirmPush(), confirmPush()];
    await new Promise((r) => setTimeout(r, 5));
    expect(core.count('GET /api/v1/push')).toBe(1);
    core.on('GET /api/v1/push', () => json(info()));
    answer(json(info()));
    await Promise.all([...first, ...later]);
    expect(core.count('GET /api/v1/push')).toBe(2);
  });

  it('turns off only after the renewal under way, which cannot undo it', async () => {
    await wasOn();
    let answer!: (r: Response) => void;
    core.on('PUT /api/v1/push/subscription', () => new Promise((r) => (answer = r)));
    const confirming = confirmPush();
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    const turning = turnOff();
    await new Promise((r) => setTimeout(r, 5));
    expect(writes()).toHaveLength(1);
    answer(done());
    await Promise.all([confirming, turning]);
    expect(writes()).toEqual(['PUT /api/v1/push/subscription', 'DELETE /api/v1/push/subscription']);
    expect(push.state).toBe('off');
    expect(browser.subscription).toBeUndefined();
  });
});

describe('signing out', () => {
  const nothingKept = async () => {
    expect(await allStored()).toEqual([]);
    expect(await flags()).toEqual({ wanted: undefined, opens: 'safari' });
  };

  it('forgets everything', async () => {
    await wasOn();
    await keep(parsePush(JSON.stringify({ id: 'a', title: 'a' })));
    await confirmPush();
    signOut();
    expect(push).toEqual({ state: 'loading', error: '' });
    await vi.waitFor(nothingKept);
  });

  /** Notifications the device shows, and what of this browser is asked in which order. */
  function delivered() {
    const close = vi.fn();
    const all = [{ data: { id: 'a' }, close }, { close }];
    Object.assign(navigator.serviceWorker, {
      getRegistration: () => Promise.resolve({ getNotifications: () => Promise.resolve(all) }),
    });
    return close;
  }

  it('ends the browser’s subscription, closes what was delivered and offers them again', async () => {
    const close = delivered();
    await confirmPush();
    await turnOn();
    const had = browser.subscription!;
    expect(notificationsOffered()).toBe(true);
    await forgetPush();
    expect(had.unsubscribe).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledTimes(2);
    expect(notificationsOffered()).toBe(false);
    expect(writes()).toEqual(['PUT /api/v1/push/subscription']);
    // Paired again, it is a new device to the core, which has nothing of it.
    core.on('GET /api/v1/push', () => json(info()));
    await confirmPush();
    expect(push).toEqual({ state: 'off', error: '' });
    expect(writes()).toEqual(['PUT /api/v1/push/subscription']);
  });

  it('keeps nothing of a push that comes while the browser doesn’t end it', async () => {
    const close = delivered();
    await wasOn(new Subscription('https://push.example.com/had'));
    await keep(parsePush(JSON.stringify({ id: 'a', title: 'a' })));
    browser.subscription!.unsubscribe.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // It never waits: the connection says so, and the store is emptied, before the browser answers.
    signOut();
    expect(push).toEqual({ state: 'loading', error: '' });
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    await nothingKept();
    await keep(parsePush(JSON.stringify({ id: 'late', title: 'late' })));
    await nothingKept();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(2));
  });

  it('forgets everything on a 401', async () => {
    await wasOn();
    await keep(parsePush(JSON.stringify({ id: 'a', title: 'a' })));
    core.on('GET /api/v1/push', () => problem(401, 'proxy.api-sign-in'));
    await confirmPush();
    expect(push).toEqual({ state: 'loading', error: '' });
    await vi.waitFor(nothingKept);
  });

  it('writes nothing after it, though a turn on was under way', async () => {
    await confirmPush();
    let subscribed!: (s: Subscription) => void;
    browser.subscribe.mockImplementation(() => new Promise((r) => (subscribed = r)));
    const turning = turnOn();
    await vi.waitFor(() => expect(browser.subscribe).toHaveBeenCalled());
    signOut();
    const made = new Subscription(sent.endpoint);
    subscribed(made);
    await turning;
    expect(made.unsubscribe).toHaveBeenCalledOnce();
    await nothingKept();
    expect(push).toEqual({ state: 'loading', error: '' });
    expect(writes()).toEqual([]);
  });

  it('subscribes to nothing after it', async () => {
    await wasOn();
    const found: ((s: null) => void)[] = [];
    const getSubscription = vi.fn(() => new Promise<null>((r) => void found.push(r)));
    device({
      serviceWorker: {
        ready: Promise.resolve({
          active: worker,
          pushManager: { getSubscription, subscribe: browser.subscribe },
        }),
      },
    });
    const confirming = confirmPush();
    await vi.waitFor(() => expect(getSubscription).toHaveBeenCalled());
    signOut();
    found.forEach((answer) => answer(null));
    await confirming;
    expect(browser.subscribe).not.toHaveBeenCalled();
  });

  it('unsubscribes what was just made when the core answers it with a 401', async () => {
    await confirmPush();
    core.on('PUT /api/v1/push/subscription', () => problem(401, 'proxy.api-sign-in'));
    await turnOn();
    expect(browser.subscription).toBeUndefined();
    expect(push).toEqual({ state: 'loading', error: '' });
  });

  it('is not held up by storage that fails', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    signOut();
    await expect(forgetPush()).resolves.toBeUndefined();
  });
});

describe('confirmPush for a device that does not want them', () => {
  const left = () => json(info({ endpoint: 'https://push.example.com/left' }));

  beforeEach(() => setFlags({ wanted: false }));

  it('tells the core again that they are off, if it still has a subscription', async () => {
    core.on('GET /api/v1/push', left);
    await confirmPush();
    expect(writes()).toEqual(['DELETE /api/v1/push/subscription']);
    expect(push).toEqual({ state: 'off', error: '' });
  });

  it('does so where they are blocked too', async () => {
    browser.permission = 'denied';
    core.on('GET /api/v1/push', left);
    await confirmPush();
    expect(writes()).toEqual(['DELETE /api/v1/push/subscription']);
    expect(push.state).toBe('denied');
  });

  it('is off and says so when the core cannot be told, and tells it next time', async () => {
    core.on('GET /api/v1/push', left);
    core.on('DELETE /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    await confirmPush();
    expect(push).toEqual({
      state: 'off',
      error: "Couldn't turn off notifications: Broken",
    });
    core.on('DELETE /api/v1/push/subscription', done);
    await tryAgain();
    expect(writes()).toHaveLength(2);
    expect(push).toEqual({ state: 'off', error: '' });
  });

  it('ends what a turning off left on the core', async () => {
    await confirmPush();
    await turnOn();
    core.on('DELETE /api/v1/push/subscription', () => {
      throw new TypeError('Failed to fetch');
    });
    await turnOff();
    expect(push.state).toBe('off');
    core.on('GET /api/v1/push', left);
    core.on('DELETE /api/v1/push/subscription', done);
    await confirmPush();
    expect(writes().slice(-2)).toEqual([
      'DELETE /api/v1/push/subscription',
      'DELETE /api/v1/push/subscription',
    ]);
    expect(push).toEqual({ state: 'off', error: '' });
  });
});

describe('whether they are wanted', () => {
  it('goes with the person, not with whether they work', async () => {
    expect(pushWanted()).toBe(false);
    await wasOn();
    browser.permission = 'denied';
    await confirmPush();
    expect(push.state).toBe('stopped');
    expect(pushWanted()).toBe(true);
    await turnOff();
    expect(push.state).toBe('off');
    expect(pushWanted()).toBe(false);
  });

  it('holds while the core has not taken a turning on, until signed out', async () => {
    core.on('PUT /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    await confirmPush();
    await turnOn();
    expect(push.state).toBe('off');
    expect(pushWanted()).toBe(true);
    signOut();
    expect(pushWanted()).toBe(false);
  });

  it('is off when neither side could be told that stopped ones are', async () => {
    await wasOn(new Subscription('https://push.example.com/had'));
    browser.permission = 'denied';
    await confirmPush();
    expect(push.state).toBe('stopped');
    core.on('DELETE /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    browser.subscription!.unsubscribe.mockRejectedValue(new DOMException('no', 'AbortError'));
    await turnOff();
    expect(push).toEqual({ state: 'off', error: "Couldn't turn off notifications: Broken" });
    expect(pushWanted()).toBe(false);
  });

  it('is so again when turning off did nothing', async () => {
    await confirmPush();
    await turnOn();
    core.on('DELETE /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    browser.subscription!.unsubscribe.mockRejectedValue(new DOMException('no', 'AbortError'));
    await turnOff();
    expect(pushWanted()).toBe(true);
  });
});

describe('tryAgain', () => {
  it('does again what failed: a turning on asks in the tap itself', async () => {
    browser.subscribe.mockRejectedValueOnce(new DOMException('No push service', 'AbortError'));
    await confirmPush();
    await turnOn();
    expect(push.error).toContain('No push service');
    browser.requestPermission.mockClear();
    const trying = tryAgain();
    expect(browser.requestPermission).toHaveBeenCalledOnce();
    await trying;
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('turns off again after neither side did', async () => {
    await confirmPush();
    await turnOn();
    core.on('DELETE /api/v1/push/subscription', () => problem(500, 'control.internal', 'Broken'));
    browser.subscription!.unsubscribe.mockRejectedValueOnce(new DOMException('no', 'AbortError'));
    await turnOff();
    expect(push.state).toBe('on');
    core.on('DELETE /api/v1/push/subscription', done);
    await tryAgain();
    expect(push).toEqual({ state: 'off', error: '' });
  });

  it('checks again after a launch that failed', async () => {
    core.on('GET /api/v1/push', () => problem(500, 'control.internal', 'Broken'));
    await confirmPush();
    expect(push.state).toBe('loading');
    core.on('GET /api/v1/push', () => json(info()));
    await tryAgain();
    expect(push).toEqual({ state: 'off', error: '' });
  });
});

describe('changeSettings', () => {
  const set = (row: string, off: boolean) => (s: PushSettings) => ({
    ...s,
    off: [...s.off.filter((r) => r !== row), ...(off ? [row] : [])] as PushSettings['off'],
  });
  const puts = () =>
    core.calls
      .filter((c) => c.path === '/api/v1/push/settings')
      .map((c) => JSON.parse(c.body!) as PushSettings);

  /** The core answers each save when the test says so. */
  function held() {
    const answers: ((r: Response) => void)[] = [];
    core.on('PUT /api/v1/push/settings', () => new Promise((r) => void answers.push(r)));
    return answers;
  }

  beforeEach(async () => {
    core.on('PUT /api/v1/push/settings', done);
    await confirmPush();
  });

  it('has the new ones at once, and saves the whole of them as they came', async () => {
    const odd = { off: ['tides'], muted: [], quiet: { from: 22 } } as unknown as PushSettings;
    core.on('GET /api/v1/push', () => json(info({ settings: odd })));
    await confirmPush();
    const saving = changeSettings(set('projects', true));
    expect(pushSettings()?.off).toEqual(['tides', 'projects']);
    expect(await saving).toBe(true);
    expect(puts()).toEqual([{ ...odd, off: ['tides', 'projects'] }]);
    expect(pushSettings()?.off).toEqual(['tides', 'projects']);
  });

  it('sends quick changes one after the other, each with the ones before it', async () => {
    const answers = held();
    const saves = [
      changeSettings(set('projects', true)),
      changeSettings(set('devices', true)),
      changeSettings(set('projects', false)),
    ];
    for (let i = 0; i < 3; i++) {
      await vi.waitFor(() => expect(answers).toHaveLength(i + 1));
      expect(pushSettings()?.off).toEqual(['devices']);
      answers[i](done());
    }
    await Promise.all(saves);
    expect(puts().map((p) => p.off)).toEqual([['projects'], ['projects', 'devices'], ['devices']]);
    expect(pushSettings()?.off).toEqual(['devices']);
  });

  it('takes back only the change that failed, and says why', async () => {
    const answers = held();
    const first = changeSettings(set('projects', true));
    const second = changeSettings(set('devices', true));
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0](problem(400, 'notify.invalid', 'Not that one'));
    await expect(first).rejects.toThrow("Couldn't save it: Not that one");
    // An answer from the core leaves nothing to ask.
    expect(core.count('GET /api/v1/push')).toBe(1);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(pushSettings()?.off).toEqual(['devices']);
    answers[1](done());
    await second;
    expect(puts()[1].off).toEqual(['devices']);
    expect(pushSettings()?.off).toEqual(['devices']);
  });

  it('is not undone by a read that began before it was saved', async () => {
    let answer!: (r: Response) => void;
    core.on('GET /api/v1/push', () => new Promise((r) => (answer = r)));
    const reading = confirmPush();
    await vi.waitFor(() => expect(core.count('GET /api/v1/push')).toBe(2));
    await changeSettings(set('projects', true));
    answer(json(info()));
    await reading;
    expect(pushSettings()?.off).toEqual(['projects']);
  });

  const lost = () => {
    throw new TypeError('Failed to fetch');
  };
  const has = (off: string[]) => () =>
    json(info({ settings: { off, muted: [] } as unknown as PushSettings }));

  it('takes a change back that got lost, once the core says it lacks it', async () => {
    core.on('PUT /api/v1/push/settings', lost);
    await expect(changeSettings(set('projects', true))).rejects.toThrow(
      "Couldn't save it: Can't reach leto",
    );
    expect(core.count('GET /api/v1/push')).toBe(2);
    expect(pushSettings()?.off).toEqual([]);
  });

  it('keeps a change the core took, though its answer was lost', async () => {
    core.on('PUT /api/v1/push/settings', () => {
      core.on('GET /api/v1/push', has(['projects']));
      return lost();
    });
    expect(await changeSettings(set('projects', true))).toBe(true);
    expect(pushSettings()?.off).toEqual(['projects']);
  });

  it('says it cannot tell while the reading fails too, and reads before the next save', async () => {
    core.on('PUT /api/v1/push/settings', lost);
    core.on('GET /api/v1/push', lost);
    const failure = await changeSettings(set('projects', true)).catch((e: unknown) => e);
    expect(failureText(failure)).toBe("Can't tell whether it was saved: Can't reach leto");
    // Still not to be reached: this one was never sent.
    core.on('PUT /api/v1/push/settings', done);
    const next = await changeSettings(set('devices', true)).catch((e: unknown) => e);
    expect(failureText(next)).toBe("Couldn't save it: Can't reach leto");
    expect(puts()).toHaveLength(1);
    // The core had taken the first.
    core.on('GET /api/v1/push', has(['projects']));
    await changeSettings(set('devices', true));
    expect(puts()[1].off).toEqual(['projects', 'devices']);
    expect(pushSettings()?.off).toEqual(['projects', 'devices']);
    expect(failureText(failure)).toBe('');
  });

  it('shows what the core has at the next confirmation after not knowing', async () => {
    core.on('PUT /api/v1/push/settings', lost);
    core.on('GET /api/v1/push', lost);
    const failure = await changeSettings(set('projects', true)).catch((e: unknown) => e);
    core.on('GET /api/v1/push', has(['projects']));
    await confirmPush();
    expect(pushSettings()?.off).toEqual(['projects']);
    expect(failureText(failure)).toBe('');
  });

  it('ends a save that takes too long, so that it cannot pass the next', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    stop();
    const fetch: typeof core.fetch = (input, init) => {
      if (init?.method === 'PUT') signals.push(init.signal);
      return core.fetch(input, init);
    };
    stop = startState(createClient({ fetch }), { EventSource: FakeEventSource });
    core.on('PUT /api/v1/push/settings', () => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = changeSettings(set('projects', true)).catch((e: unknown) => e);
    const second = changeSettings(set('devices', true));
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    expect(signals[0]?.aborted).toBe(false);
    core.on('PUT /api/v1/push/settings', done);
    await vi.advanceTimersByTimeAsync(30_000);
    vi.useRealTimers();
    expect(signals[0]?.aborted).toBe(true);
    expect(failureText(await first)).toMatch(/^Couldn't save it: Can't reach/);
    await second;
    expect(core.calls.slice(-3).map((c) => `${c.method} ${c.path}`)).toEqual([
      'PUT /api/v1/push/settings',
      'GET /api/v1/push',
      'PUT /api/v1/push/settings',
    ]);
    expect(puts()[1].off).toEqual(['devices']);
    expect(pushSettings()?.off).toEqual(['devices']);
  });

  it('says that the browser is no longer paired by the state', async () => {
    core.on('PUT /api/v1/push/settings', () => problem(409, 'notify.device-needed'));
    expect(await changeSettings(set('projects', true))).toBe(false);
    expect(push.state).toBe('not-paired');
    expect(pushSettings()?.off).toEqual([]);
  });

  it('sends nothing more once signed out', async () => {
    const answers = held();
    const saves = [changeSettings(set('projects', true)), changeSettings(set('devices', true))];
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    signOut();
    answers[0](done());
    expect(await Promise.all(saves)).toEqual([false, false]);
    expect(puts()).toHaveLength(1);
    expect(pushSettings()).toBeUndefined();
  });
});

describe('testPush', () => {
  const result = (over: object) => () => json({ id: 't', duplicate: false, delivered: 0, ...over });

  beforeEach(async () => {
    await confirmPush();
    await turnOn();
  });

  it('says that it was sent', async () => {
    core.on('POST /api/v1/push/test', result({ delivered: 1 }));
    expect(await testPush()).toBe('Sent. It should arrive in a few seconds.');
  });

  it('gives the push service’s refusal in the core’s own words', async () => {
    core.on('POST /api/v1/push/test', result({ reason: 'push-failed' }));
    core.on('GET /api/v1/devices', () =>
      json([
        { name: 'Phone', push: { last_error: 'not this one' } },
        { name: 'iPad', push: { last_error: 'the push service said 403' } },
      ]),
    );
    expect(await testPush()).toBe("It couldn't be delivered: the push service said 403");
    // Sending the subscription again clears why on the core, so it is asked for first.
    await vi.waitFor(() => expect(bodies()).toHaveLength(2));
    const calls = core.calls.map((c) => `${c.method} ${c.path}`);
    expect(calls.lastIndexOf('PUT /api/v1/push/subscription')).toBeGreaterThan(
      calls.indexOf('GET /api/v1/devices'),
    );
    expect(calls.lastIndexOf('GET /api/v1/push')).toBeGreaterThan(
      calls.indexOf('GET /api/v1/devices'),
    );
    core.on('GET /api/v1/devices', () => problem(500, 'control.internal'));
    expect(await testPush()).toBe("It couldn't be delivered to this device's push service.");
  });

  it('says that nobody is subscribed, and sends the subscription again', async () => {
    core.on('POST /api/v1/push/test', result({ reason: 'no-devices' }));
    const before = bodies().length;
    expect(await testPush()).toBe("leto wasn't set to push to this device. Try again in a moment.");
    await vi.waitFor(() => expect(bodies()).toHaveLength(before + 1));
  });

  it('says that the core serves no network', async () => {
    core.on('POST /api/v1/push/test', result({ reason: 'not-networked' }));
    expect(await testPush()).toBe("leto doesn't serve the network, so it can't push.");
  });

  it('says why when it cannot be asked', async () => {
    core.on('POST /api/v1/push/test', () => problem(500, 'control.internal', 'Broken'));
    expect(await testPush()).toBe("Couldn't send a test: Broken");
    core.on(
      'POST /api/v1/push/test',
      () =>
        new Response(JSON.stringify({ title: 'Too many requests', status: 429 }), {
          status: 429,
          headers: { 'Retry-After': '20' },
        }),
    );
    expect(await testPush()).toBe('Too many requests just now. Try again in 20 seconds.');
  });
});
