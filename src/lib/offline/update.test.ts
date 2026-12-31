import { describe, expect, it } from 'vitest';
import {
  checkDue,
  checkEvery,
  isSkipWaiting,
  controllerChanged,
  expectTakeover,
  offerUpdate,
  skipWaitingMessage,
  watchUpdates,
  type ContainerLike,
  type DocumentLike,
  type RegistrationLike,
  type StorageLike,
  type WorkerLike,
} from './update.js';

const app = 'https://leto.example/service-worker.js';
const oldPage = 'https://leto.example/sw.js';

describe('offerUpdate', () => {
  const base = { waiting: true, controller: app, dismissed: false, updatedElsewhere: false };

  it('offers a worker waiting while the app’s worker controls this page', () => {
    expect(offerUpdate(base)).toBe('ready');
  });

  it('offers nothing on the first install, when no worker controls the page', () => {
    expect(offerUpdate({ ...base, controller: undefined })).toBe('none');
  });

  it('offers nothing while the old page’s worker controls it: the app’s takes over by itself', () => {
    expect(offerUpdate({ ...base, controller: oldPage })).toBe('none');
  });

  it('offers nothing with no worker waiting, or once dismissed', () => {
    expect(offerUpdate({ ...base, waiting: false })).toBe('none');
    expect(offerUpdate({ ...base, dismissed: true })).toBe('none');
  });

  it('says another tab updated the app, dismissed before or not', () => {
    expect(offerUpdate({ ...base, waiting: false, updatedElsewhere: true })).toBe('updated');
    expect(offerUpdate({ ...base, dismissed: true, updatedElsewhere: true })).toBe('updated');
  });
});

describe('controllerChanged', () => {
  const base = { asked: false, expected: false, reloaded: false, previous: app, hidden: false };

  it('reloads once this page asked, and only once', () => {
    expect(controllerChanged({ ...base, asked: true })).toBe('reload');
    expect(controllerChanged({ ...base, asked: true, reloaded: true })).toBe('none');
  });

  it('never for the first install’s claim or the takeover from the old page’s worker', () => {
    expect(controllerChanged({ ...base, previous: undefined })).toBe('none');
    expect(controllerChanged({ ...base, previous: oldPage })).toBe('none');
    expect(controllerChanged({ ...base, previous: undefined, hidden: true })).toBe('none');
    expect(controllerChanged({ ...base, previous: oldPage, hidden: true })).toBe('none');
  });

  it('another tab moved to a new version: a hidden page reloads, a visible one is told', () => {
    expect(controllerChanged({ ...base, hidden: true })).toBe('reload');
    expect(controllerChanged({ ...base, hidden: true, reloaded: true })).toBe('none');
    expect(controllerChanged(base)).toBe('updated');
  });

  it('nothing for one this page had take over as it is of its build, unless it asked too', () => {
    expect(controllerChanged({ ...base, expected: true })).toBe('none');
    expect(controllerChanged({ ...base, expected: true, hidden: true })).toBe('none');
    expect(controllerChanged({ ...base, expected: true, asked: true })).toBe('reload');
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
  constructor(
    public state: string,
    public scriptURL = app,
  ) {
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
  controller: FakeWorker | null = null;
  ready: Promise<RegistrationLike>;
  constructor(public registration: FakeRegistration) {
    super();
    this.ready = Promise.resolve(registration);
  }
  // A worker takes control of the page.
  control(worker: FakeWorker | null) {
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
  registration = new FakeRegistration(),
}: { controlled?: boolean; storage?: StorageLike; registration?: FakeRegistration } = {}) {
  const container = new FakeContainer(registration);
  if (controlled) container.controller = new FakeWorker('activated');
  const document = new FakeDocument();
  let now = 1_000_000;
  let reloads = 0;
  const offers: string[] = [];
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
    expect(t.offers.at(-1)).toBe('none');
    t.registration.install();
    expect(t.offers.at(-1)).toBe('ready');
  });

  it('offers one already waiting when the page loads', async () => {
    const registration = new FakeRegistration();
    registration.waiting = new FakeWorker('installed');
    const container = new FakeContainer(registration);
    container.controller = new FakeWorker('activated');
    const offers: string[] = [];
    watchUpdates({ container, document: new FakeDocument(), reload: () => {}, now: () => 0 }, (o) =>
      offers.push(o),
    );
    await settle();
    expect(offers).toEqual(['ready']);
  });

  it('offers nothing on the first install, and does not reload when it claims the page', async () => {
    const t = setup({ controlled: false });
    await settle();
    const worker = t.registration.install();
    expect(t.offers.at(-1)).toBe('none');
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(0);
    expect(t.offers.at(-1)).toBe('none');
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

  it('a worker already installing when it attaches is followed too', async () => {
    // The browser's own check after the navigation found the next build before the app mounted:
    // updatefound has been and gone.
    const registration = new FakeRegistration();
    const worker = new FakeWorker('installing');
    registration.installing = worker;
    const t = setup({ registration });
    await settle();
    expect(t.offers.at(-1)).toBe('none');
    registration.installing = null;
    registration.waiting = worker;
    worker.become('installed');
    expect(t.offers.at(-1)).toBe('ready');
  });

  it('another tab took the new version: visible, says so, and Reload reloads', async () => {
    const t = setup();
    await settle();
    const worker = t.registration.install();
    expect(t.offers.at(-1)).toBe('ready');
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(0);
    expect(t.offers.at(-1)).toBe('updated');
    t.updates.apply();
    expect(t.reloads()).toBe(1);
    expect(worker.messages).toEqual([]);
  });

  it('another tab took the new version: hidden, reloads at once', async () => {
    const t = setup();
    await settle();
    const worker = t.registration.install();
    t.document.visibilityState = 'hidden';
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(1);
  });

  it('this page had its own build take over: no reload, and nothing offered', async () => {
    const t = setup();
    await settle();
    const worker = t.registration.install();
    expect(t.offers.at(-1)).toBe('ready');
    expectTakeover(worker);
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(0);
    expect(t.offers.at(-1)).toBe('none');
    // The next one is another tab's again.
    t.container.control(t.registration.install());
    expect(t.offers.at(-1)).toBe('updated');
  });

  it('the takeover from the old page’s worker offers nothing and reloads nothing', async () => {
    const t = setup({ controlled: false });
    t.container.controller = new FakeWorker('activated', oldPage);
    await settle();
    const worker = t.registration.install();
    expect(t.offers.at(-1)).toBe('none');
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.reloads()).toBe(0);
    expect(t.offers.at(-1)).toBe('none');
  });

  it('Not now hides that another tab updated the app, for this page', async () => {
    const t = setup();
    await settle();
    const worker = t.registration.install();
    t.registration.waiting = null;
    t.container.control(worker);
    expect(t.offers.at(-1)).toBe('updated');
    t.updates.dismiss();
    expect(t.offers.at(-1)).toBe('none');
  });

  it('dismissed, offers nothing for the rest of the session', async () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: kept.set.bind(kept) };
    const t = setup({ storage });
    await settle();
    t.registration.install();
    t.updates.dismiss();
    expect(t.offers.at(-1)).toBe('none');
    t.updates.stop();
    // The page reloaded in the same session: still dismissed.
    const again = setup({ storage });
    again.registration.waiting = new FakeWorker('installed');
    await settle();
    expect(again.offers.at(-1)).toBe('none');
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
    expect(t.offers.at(-1)).toBe('ready');
    t.updates.dismiss();
    expect(t.offers.at(-1)).toBe('none');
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
