import { describe, expect, it } from 'vitest';
import {
  checkDue,
  checkEvery,
  isSkipWaiting,
  offerUpdate,
  reloadOnControllerChange,
  skipWaitingMessage,
  watchUpdates,
  type ContainerLike,
  type DocumentLike,
  type RegistrationLike,
  type StorageLike,
  type WorkerLike,
} from './update.js';

describe('offerUpdate', () => {
  it('offers a worker waiting while this page is controlled', () => {
    expect(offerUpdate({ waiting: true, controlled: true, dismissed: false })).toBe(true);
  });

  it('offers nothing on the first install, when no worker controls the page', () => {
    expect(offerUpdate({ waiting: true, controlled: false, dismissed: false })).toBe(false);
  });

  it('offers nothing with no worker waiting, or once dismissed', () => {
    expect(offerUpdate({ waiting: false, controlled: true, dismissed: false })).toBe(false);
    expect(offerUpdate({ waiting: true, controlled: true, dismissed: true })).toBe(false);
  });
});

describe('reloadOnControllerChange', () => {
  it('reloads once this page asked, and only once', () => {
    expect(reloadOnControllerChange({ asked: true, reloaded: false })).toBe(true);
    expect(reloadOnControllerChange({ asked: true, reloaded: true })).toBe(false);
  });

  it('never for a change it did not ask for: the first install, the old page’s worker', () => {
    expect(reloadOnControllerChange({ asked: false, reloaded: false })).toBe(false);
  });
});

describe('checkDue', () => {
  it('checks again at most every few minutes', () => {
    expect(checkDue(0, checkEvery - 1)).toBe(false);
    expect(checkDue(0, checkEvery)).toBe(true);
  });
});

describe('isSkipWaiting', () => {
  it('knows the page’s message and nothing else', () => {
    expect(isSkipWaiting(skipWaitingMessage)).toBe(true);
    expect(isSkipWaiting({ type: 'skip-waiting' })).toBe(true);
    expect(isSkipWaiting({ type: 'other' })).toBe(false);
    expect(isSkipWaiting('skip-waiting')).toBe(false);
    expect(isSkipWaiting(null)).toBe(false);
  });
});

class FakeWorker extends EventTarget implements WorkerLike {
  messages: unknown[] = [];
  constructor(public state: string) {
    super();
  }
  postMessage(message: unknown) {
    this.messages.push(message);
  }
  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget implements RegistrationLike {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  updates = 0;
  failUpdate = false;
  update() {
    this.updates++;
    return this.failUpdate ? Promise.reject(new Error('offline')) : Promise.resolve();
  }
  // A new worker found, installed and left waiting.
  install() {
    const worker = new FakeWorker('installing');
    this.installing = worker;
    this.dispatchEvent(new Event('updatefound'));
    this.installing = null;
    this.waiting = worker;
    worker.become('installed');
    return worker;
  }
}

class FakeContainer extends EventTarget implements ContainerLike {
  controller: unknown = null;
  ready: Promise<RegistrationLike>;
  constructor(public registration: FakeRegistration) {
    super();
    this.ready = Promise.resolve(registration);
  }
  // A worker takes control of the page.
  control(worker: unknown) {
    this.controller = worker;
    this.dispatchEvent(new Event('controllerchange'));
  }
}

class FakeDocument extends EventTarget implements DocumentLike {
  visibilityState = 'visible';
  show(state: string) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function setup({
  controlled = true,
  storage,
}: { controlled?: boolean; storage?: StorageLike } = {}) {
  const registration = new FakeRegistration();
  const container = new FakeContainer(registration);
  if (controlled) container.controller = new FakeWorker('activated');
  const document = new FakeDocument();
  let now = 1_000_000;
  let reloads = 0;
  const offers: boolean[] = [];
  const updates = watchUpdates(
    {
      container,
      document,
      reload: () => reloads++,
      now: () => now,
      storage,
    },
    (offer) => offers.push(offer),
  );
  return {
    registration,
    container,
    document,
    updates,
    offers,
    reloads: () => reloads,
    advance: (ms: number) => (now += ms),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('watchUpdates', () => {
  it('offers a new worker once it is installed and waiting', async () => {
    const t = setup();
    await settle();
    expect(t.offers.at(-1)).toBe(false);
    t.registration.install();
    expect(t.offers.at(-1)).toBe(true);
  });

  it('offers one already waiting when the page loads', async () => {
    const registration = new FakeRegistration();
    registration.waiting = new FakeWorker('installed');
    const container = new FakeContainer(registration);
    container.controller = new FakeWorker('activated');
    const offers: boolean[] = [];
    watchUpdates({ container, document: new FakeDocument(), reload: () => {}, now: () => 0 }, (o) =>
      offers.push(o),
    );
    await settle();
    expect(offers).toEqual([true]);
  });

  it('offers nothing on the first install, and does not reload when it claims the page', async () => {
    const t = setup({ controlled: false });
    await settle();
    const worker = t.registration.install();
    expect(t.offers.at(-1)).toBe(false);
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(0);
    expect(t.offers.at(-1)).toBe(false);
  });

  it('Reload asks the waiting worker to skip waiting, and reloads once it controls the page', async () => {
    const t = setup();
    await settle();
    const worker = t.registration.install();
    t.updates.apply();
    expect(worker.messages).toEqual([skipWaitingMessage]);
    expect(t.reloads()).toBe(0);
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(1);
    // A second change before the reload lands reloads no more.
    t.container.control(new FakeWorker('activated'));
    expect(t.reloads()).toBe(1);
  });

  it('does not reload when another page took the new version, and offers it no more', async () => {
    const t = setup();
    await settle();
    const worker = t.registration.install();
    expect(t.offers.at(-1)).toBe(true);
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(0);
    expect(t.offers.at(-1)).toBe(false);
  });

  it('dismissed, offers nothing for the rest of the session', async () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: kept.set.bind(kept) };
    const t = setup({ storage });
    await settle();
    t.registration.install();
    t.updates.dismiss();
    expect(t.offers.at(-1)).toBe(false);
    t.updates.stop();
    // The page reloaded in the same session: still dismissed.
    const again = setup({ storage });
    again.registration.waiting = new FakeWorker('installed');
    await settle();
    expect(again.offers.at(-1)).toBe(false);
  });

  it('dismisses all the same when storage throws', async () => {
    const storage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const t = setup({ storage });
    await settle();
    t.registration.install();
    expect(t.offers.at(-1)).toBe(true);
    t.updates.dismiss();
    expect(t.offers.at(-1)).toBe(false);
  });

  it('checks for a release when the app becomes visible again, at most every few minutes', async () => {
    const t = setup();
    await settle();
    t.document.show('hidden');
    t.advance(checkEvery);
    t.document.show('visible');
    expect(t.registration.updates).toBe(1);
    t.document.show('hidden');
    t.advance(checkEvery - 1);
    t.document.show('visible');
    expect(t.registration.updates).toBe(1);
    t.advance(1);
    t.registration.failUpdate = true;
    t.document.show('visible');
    expect(t.registration.updates).toBe(2);
    await settle();
  });

  it('follows nothing once stopped', async () => {
    const t = setup();
    t.updates.stop();
    await settle();
    t.registration.install();
    t.advance(checkEvery);
    t.document.show('visible');
    expect(t.offers).toEqual([]);
    expect(t.registration.updates).toBe(0);
  });
});
