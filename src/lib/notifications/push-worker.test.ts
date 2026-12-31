import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { skipWaitingMessage, watchUpdates } from '#lib/offline/update.js';
import { answerPushQuestion, pushWorker } from './push-worker.js';

const build = '200';

/** A worker of its build; one from before notifications has none, and doesn't answer. */
class FakeWorker extends EventTarget {
  onSkip = () => {};
  scriptURL = 'https://leto.example/service-worker.js';
  asked = 0;
  skipped = 0;
  constructor(
    public state: string,
    private its?: string,
    private delay = 0,
  ) {
    super();
  }
  postMessage(data: unknown, ports?: unknown) {
    if (data === skipWaitingMessage) {
      this.skipped++;
      return this.onSkip();
    }
    this.asked++;
    const event = { data, ports: ports as MessagePort[] };
    setTimeout(() => this.its && answerPushQuestion(event, this.its), this.delay);
  }
  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

/** The registration, in which a waiting worker takes over as it is asked to. */
function registered(active: FakeWorker, found?: FakeWorker) {
  const r = {
    active,
    waiting: null as FakeWorker | null,
    installing: null as FakeWorker | null,
    update: vi.fn(() => Promise.resolve()),
    install(worker: FakeWorker) {
      r.installing = null;
      r.waiting = worker;
      worker.onSkip = () => {
        r.waiting = null;
        r.active = worker;
        worker.become('activating');
        setTimeout(() => worker.become('activated'), 50);
      };
      worker.become('installed');
    },
  };
  if (found) r.install(found);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** How it ends, with the time run as far as it needs. */
async function outcome(run: Promise<void>): Promise<string> {
  let ended: string | undefined;
  run.then(
    () => (ended = 'ready'),
    (e: Error) => (ended = e.message),
  );
  for (let i = 0; i < 600 && ended === undefined; i++) {
    await vi.advanceTimersByTimeAsync(50);
    // A port's message comes in a task of its own.
    await new Promise((r) => setImmediate(r));
  }
  return ended ?? 'nothing';
}

const stuck = 'an older version of the app is still running. Close the app and open it again.';

describe('pushWorker', () => {
  it('is content with an active worker that answers, though another waits', async () => {
    const r = registered(new FakeWorker('activated', '100'), new FakeWorker('installed', build));
    expect(await outcome(pushWorker(r, build))).toBe('ready');
    expect(r.waiting?.skipped).toBe(0);
    expect(r.update).not.toHaveBeenCalled();
  });

  it('gives a worker that has to start the time to', async () => {
    const r = registered(new FakeWorker('activated', build, 2000), new FakeWorker('installed'));
    expect(await outcome(pushWorker(r, build))).toBe('ready');
  });

  it('has the waiting worker take over, and waits until it is active', async () => {
    const next = new FakeWorker('installed', build);
    const r = registered(new FakeWorker('activated'), next);
    expect(await outcome(pushWorker(r, build))).toBe('ready');
    expect(next.skipped).toBe(1);
    expect(r.active).toBe(next);
    expect(next.state).toBe('activated');
  });

  it('waits for one that is still installing', async () => {
    const next = new FakeWorker('installing', build);
    const r = registered(new FakeWorker('activated'));
    r.installing = next;
    setTimeout(() => r.install(next), 8000);
    expect(await outcome(pushWorker(r, build))).toBe('ready');
    expect(r.active).toBe(next);
  });

  it('looks for a new one when there is none yet', async () => {
    const next = new FakeWorker('installing', build);
    const r = registered(new FakeWorker('activated'));
    r.update.mockImplementation(() => {
      r.installing = next;
      setTimeout(() => r.install(next), 1000);
      return Promise.resolve();
    });
    expect(await outcome(pushWorker(r, build))).toBe('ready');
    expect(r.active).toBe(next);
  });

  it('fails with what to do when there is none', async () => {
    const r = registered(new FakeWorker('activated'));
    expect(await outcome(pushWorker(r, build))).toBe(stuck);
    expect(r.update).toHaveBeenCalledOnce();
  });

  it('fails so when looking for one fails, or never ends', async () => {
    const r = registered(new FakeWorker('activated'));
    r.update.mockRejectedValueOnce(new TypeError('offline'));
    expect(await outcome(pushWorker(r, build))).toBe(stuck);
    r.update.mockReturnValueOnce(new Promise(() => {}));
    expect(await outcome(pushWorker(r, build))).toBe(stuck);
  });

  it('lets none take over that handles no pushes either', async () => {
    const next = new FakeWorker('installed');
    expect(await outcome(pushWorker(registered(new FakeWorker('activated'), next), build))).toBe(
      stuck,
    );
    expect(next.skipped).toBe(0);
  });

  it.each([
    ['its own build', build, 'none'],
    ['a newer build', '300', 'updated'],
  ])('tells the page of a takeover by %s: %s', async (_, its, said) => {
    const next = new FakeWorker('installed', its);
    const r = registered(new FakeWorker('activated'), next);
    const container = Object.assign(new EventTarget(), {
      controller: r.active as FakeWorker,
      ready: Promise.resolve(Object.assign(r, { addEventListener: () => {} })),
    });
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    let offer = '';
    const reload = vi.fn();
    watchUpdates({ container, document, reload, now: () => 0 }, (o) => (offer = o));
    expect(await outcome(pushWorker(r, build))).toBe('ready');
    container.controller = next;
    container.dispatchEvent(new Event('controllerchange'));
    expect(offer).toBe(said);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('answerPushQuestion', () => {
  it('leaves other messages alone', () => {
    const port = { postMessage: vi.fn() } as unknown as MessagePort;
    for (const data of [skipWaitingMessage, null, 'handles-push', undefined]) {
      expect(answerPushQuestion({ data, ports: [port] }, build)).toBe(false);
    }
    expect(port.postMessage).not.toHaveBeenCalled();
  });
});
