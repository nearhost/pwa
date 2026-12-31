import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '#lib/api/client.js';
import { FakeEventSource, fakeFetch, json, session, state } from '#lib/api/testing.js';
import { startState } from '#lib/state.svelte.js';
import { sayPresence, startPresence } from './presence.js';
import { push } from './push.svelte.js';

const path = 'POST /api/v1/notifications/presence';

let core: ReturnType<typeof fakeFetch>;
let kept: (boolean | undefined)[];
let stops: (() => void)[] = [];
let page: EventTarget & { visibilityState: DocumentVisibilityState };

const said = () =>
  core.calls
    .filter((c) => `${c.method} ${c.path}` === path)
    .map((c) => (JSON.parse(c.body!) as { visible: boolean }).visible);

async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}

function turn(visibility: DocumentVisibilityState) {
  page.visibilityState = visibility;
  page.dispatchEvent(new Event('visibilitychange'));
}
const leavePage = () => (window as unknown as EventTarget).dispatchEvent(new Event('pagehide'));

async function start(sent?: (init: RequestInit) => void) {
  const client = createClient({
    fetch: (input, init) => {
      if (init?.method === 'POST') {
        kept.push(init.keepalive);
        sent?.(init);
      }
      return core.fetch(input, init);
    },
  });
  stops.push(startPresence(), startState(client, { EventSource: FakeEventSource }));
  await settle();
  FakeEventSource.last.open();
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.reset();
  kept = [];
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' as const });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', new EventTarget());
  core = fakeFetch();
  core.on('GET /api/v1/session', () => json(session()));
  core.on('GET /api/v1/state', () => json(state(5)));
  core.on(path, () => new Response(null, { status: 204 }));
  push.state = 'on';
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  push.state = 'loading';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('presence', () => {
  it('is said as the stream attaches, and every 30 seconds', async () => {
    await start();
    expect(said()).toEqual([true]);
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(14_000);
      FakeEventSource.last.heartbeat();
    }
    expect(said()).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(said()).toEqual([true, true, true]);
  });

  it('is said again at once when the stream is back, and not while it is away', async () => {
    await start();
    core.on('GET /api/v1/state', () => {
      throw new TypeError('no network');
    });
    FakeEventSource.last.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said()).toEqual([true]);
    core.on('GET /api/v1/state', () => json(state(5)));
    await vi.advanceTimersByTimeAsync(10_000);
    FakeEventSource.last.open();
    await settle();
    expect(said()).toEqual([true, true]);
  });

  it('ends once as the app is hidden, in a request that outlives the page', async () => {
    await start();
    turn('hidden');
    leavePage();
    await vi.advanceTimersByTimeAsync(35_000);
    expect(said()).toEqual([true, false]);
    expect(kept).toEqual([undefined, true]);
  });

  it('takes back a word still on its way before it says that the app is hidden', async () => {
    let signal: AbortSignal | null | undefined;
    core.on(path, () => new Promise<Response>(() => {}));
    await start((init) => (signal ??= init.signal));
    expect(signal?.aborted).toBe(false);
    turn('hidden');
    expect(signal?.aborted).toBe(true);
    await settle();
    expect(said()).toEqual([true, false]);
  });

  it('has one word on its way at a time, whatever the core takes to answer', async () => {
    const signals: AbortSignal[] = [];
    core.on(path, () => new Promise<Response>(() => {}));
    await start((init) => init.signal && signals.push(init.signal));
    sayPresence();
    await settle();
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    turn('hidden');
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
  });

  it('ends at pagehide alone too', async () => {
    await start();
    leavePage();
    await settle();
    expect(said()).toEqual([true, false]);
    const back = Object.assign(new Event('pageshow'), { persisted: true });
    (window as unknown as EventTarget).dispatchEvent(back);
    await settle();
    expect(said()).toEqual([true, false, true]);
  });

  it('is not said by a device that isn’t subscribed, shown or hidden', async () => {
    push.state = 'off';
    await start();
    turn('hidden');
    turn('visible');
    await vi.advanceTimersByTimeAsync(31_000);
    expect(said()).toEqual([]);
  });

  it('begins and ends with the subscription', async () => {
    push.state = 'loading';
    await start();
    push.state = 'on';
    sayPresence();
    await settle();
    expect(said()).toEqual([true]);
    push.state = 'off';
    sayPresence();
    turn('hidden');
    await vi.advanceTimersByTimeAsync(31_000);
    expect(said()).toEqual([true]);
  });

  it('is not said while the app is hidden', async () => {
    page.visibilityState = 'hidden';
    await start();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(said()).toEqual([]);
  });

  it('survives a core that refuses it', async () => {
    core.on(path, () => new Response('{}', { status: 500 }));
    await start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(said()).toEqual([true, true]);
  });
});
