import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '#lib/api/client.js';
import { FakeEventSource, fakeFetch, json, problem, session, state } from '#lib/api/testing.js';
import type { PushInfo } from '#lib/api/types.js';
import { notificationsOffered } from '#lib/settings.js';
import { signOut, startState } from '#lib/state.svelte.js';
import { parsePush } from './payload.js';
import * as store from './stored.js';
import { allStored, flags, keep, setFlags } from './stored.js';
import { confirmPush, declinePush, forgetPush, push, turnOff, turnOn } from './push.svelte.js';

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
const sent = { endpoint: 'https://push.example.com/new', auth: 'au', p256dh: 'dh' };

vi.mock('./stored.js', { spy: true });

let core: ReturnType<typeof fakeFetch>;
let stop: () => void;

function device(nav: Record<string, unknown> = {}, has = true) {
  const registration = {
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
    expect((await flags()).wanted).toBe(false);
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
    expect((await flags()).wanted).toBe(false);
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
    vi.mocked(store.setFlags).mockImplementationOnce(never);
    await hangs(turnOff, () => {});
    expect(push.state).toBe('on');
  });

  it('the service worker, which is an error and not stopped', async () => {
    await wasOn();
    const ready = registration();
    device({ serviceWorker: { ready: never() } });
    const hung = await hangs(confirmPush, () => device({ serviceWorker: { ready } }));
    expect(hung.state).toBe('loading');
    expect(hung.error).toContain("isn't fully installed yet");
    expect(push).toEqual({ state: 'on', error: '' });
  });

  it('subscribing', async () => {
    await wasOn();
    browser.subscribe.mockImplementationOnce(never);
    const hung = await hangs(confirmPush, () => {});
    expect(hung.state).toBe('loading');
    expect(hung.error).toContain("didn't answer");
    expect(push).toEqual({ state: 'on', error: '' });
  });
});

describe('what only failed for now', () => {
  it.each(['getSubscription', 'ready'])('is an error, not stopped: %s', async (step) => {
    await wasOn(new Subscription('https://push.example.com/had'));
    await confirmPush();
    const failing = () => Promise.reject(new DOMException('Busy', 'AbortError'));
    const ready = navigator.serviceWorker.ready;
    device({
      serviceWorker: {
        get ready() {
          return step === 'ready'
            ? failing()
            : Promise.resolve({ pushManager: { getSubscription: failing } });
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
    expect(await flags()).toEqual({ wanted: false, opens: 'direct' });
  };

  it('forgets everything', async () => {
    await wasOn();
    await keep(parsePush(JSON.stringify({ id: 'a', title: 'a' })));
    await confirmPush();
    signOut();
    expect(push).toEqual({ state: 'loading', error: '' });
    await vi.waitFor(nothingKept);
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
    let found!: (s: null) => void;
    const getSubscription = vi.fn(() => new Promise<null>((r) => (found = r)));
    device({
      serviceWorker: {
        ready: Promise.resolve({ pushManager: { getSubscription, subscribe: browser.subscribe } }),
      },
    });
    const confirming = confirmPush();
    await vi.waitFor(() => expect(getSubscription).toHaveBeenCalled());
    signOut();
    found(null);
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
