import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '#lib/api/client.js';
import {
  envelope,
  FakeEventSource,
  fakeFetch,
  json,
  problem,
  session,
  state,
} from '#lib/api/testing.js';
import type { NotificationRecord } from '#lib/api/types.js';
import { startState } from '#lib/state.svelte.js';
import {
  forgetNotifications,
  isKnownRead,
  load,
  markOpen,
  markRead,
  notifications,
  startNotifications,
  untilAnswered,
} from './list.svelte.js';

const record = (id: string, over: Partial<NotificationRecord> = {}): NotificationRecord => ({
  id,
  title: id,
  priority: 'normal',
  source: { kind: 'machine', name: 'mini' },
  core: 'core-1',
  created: '2026-12-31T09:00:00Z',
  read: false,
  delivered: 0,
  ...over,
});
const list = (...items: NotificationRecord[]) =>
  json({ notifications: items, unread: items.filter((n) => !n.read).length });

const path = 'GET /api/v1/notifications';
const reading = 'POST /api/v1/notifications/read';
let core: ReturnType<typeof fakeFetch>;
let stops: (() => void)[] = [];

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
}
const ids = () => notifications.items.map((n) => n.id);
const bodies = () =>
  core.calls.filter((c) => c.path.endsWith('/read')).map((c) => JSON.parse(c.body!) as unknown);

/** Answers the reads of the history one by one, by hand. */
function byHand() {
  const answers: ((r: Response) => void)[] = [];
  core.on(path, () => new Promise<Response>((r) => answers.push(r)));
  return answers;
}

async function start(open = true) {
  stops.push(
    startNotifications(),
    startState(createClient({ fetch: core.fetch }), { EventSource: FakeEventSource }),
  );
  await settle();
  if (open) {
    FakeEventSource.last.open();
    await settle();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.reset();
  core = fakeFetch();
  core.on('GET /api/v1/session', () => json(session()));
  core.on('GET /api/v1/state', () => json(state(5, { unread: 7 })));
  core.on(path, () => list(record('a')));
  core.on(reading, () => new Response(null, { status: 204 }));
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  forgetNotifications();
  vi.useRealTimers();
});

describe('the list', () => {
  it('is fetched when the stream attaches, each time, and after a reset', async () => {
    await start(false);
    expect(core.count(path)).toBe(0);
    FakeEventSource.last.open();
    await settle();
    expect(ids()).toEqual(['a']);
    core.on(path, () => list(record('b')));
    FakeEventSource.last.send({ seq: 1, kind: 'reset' });
    await settle();
    expect(ids()).toEqual(['b']);
    FakeEventSource.last.drop();
    await vi.advanceTimersByTimeAsync(1000);
    FakeEventSource.last.open();
    await settle();
    expect(core.count(path)).toBe(3);
  });

  it('counts what the state says until it is loaded, then its own', async () => {
    const answers = byHand();
    await start();
    expect(notifications.status).toBe('waiting');
    expect(notifications.unread).toBe(7);
    answers[0](list(record('a'), record('b', { read: true })));
    await settle();
    expect(notifications.status).toBe('loaded');
    expect(notifications.unread).toBe(1);
  });

  it('drops the answer of a fetch that a later one superseded', async () => {
    const answers = byHand();
    await start();
    let done = false;
    const first = load().then(() => (done = true));
    const second = load();
    answers[2](list(record('new')));
    await second;
    answers[1](list(record('old')));
    answers[0](list(record('older')));
    await first;
    expect(done).toBe(true);
    expect(ids()).toEqual(['new']);
    expect(notifications.loading).toBe(false);
  });

  it('waits, superseded, for the later one', async () => {
    const answers = byHand();
    await start();
    let done = false;
    void load().then(() => (done = true));
    void load();
    answers[1](list(record('old')));
    await settle();
    expect(done).toBe(false);
    answers[2](list(record('new')));
    await settle();
    expect(done).toBe(true);
  });

  it('applies envelopes as they come, and those of a fetch again after its answer', async () => {
    const answers = byHand();
    await start();
    const c = record('c', { created: '2026-12-31T10:00:00Z' });
    FakeEventSource.last.send(envelope(6, { kind: 'notification', notification: c }));
    FakeEventSource.last.send(envelope(7, { kind: 'read', ids: ['a'] }));
    expect(ids()).toEqual(['c']);
    answers[0](list(record('a')));
    await settle();
    expect(ids()).toEqual(['c', 'a']);
    expect(notifications.unread).toBe(1);
    FakeEventSource.last.send(envelope(8, { kind: 'read', ids: ['c'] }));
    expect(notifications.unread).toBe(0);
  });

  it('misses nothing that comes as it starts on a stream attached already', async () => {
    stops.push(startState(createClient({ fetch: core.fetch }), { EventSource: FakeEventSource }));
    await settle();
    FakeEventSource.last.open();
    const answers = byHand();
    stops.push(startNotifications());
    const c = record('c', { created: '2026-12-31T10:00:00Z' });
    FakeEventSource.last.send(envelope(6, { kind: 'notification', notification: c }));
    answers[0](list(record('a')));
    await settle();
    expect(ids()).toEqual(['c', 'a']);
  });

  it('takes those held up during a reset, though the state already has them', async () => {
    await start();
    let answerState!: (r: Response) => void;
    core.on('GET /api/v1/state', () => new Promise<Response>((r) => (answerState = r)));
    const answers = byHand();
    FakeEventSource.last.send({ seq: 1, kind: 'reset' });
    await settle();
    const c = record('c', { created: '2026-12-31T10:00:00Z' });
    FakeEventSource.last.send(envelope(2, { kind: 'notification', notification: c }));
    FakeEventSource.last.send(envelope(3, { kind: 'read', ids: ['a'] }));
    answers[0](list(record('a')));
    await settle();
    expect(ids()).toEqual(['a']);
    answerState(json(state(3)));
    await settle();
    expect(ids()).toEqual(['c', 'a']);
    expect(notifications.unread).toBe(1);
  });

  it.each([404, 501])('is not there with a core that answers %i', async (status) => {
    core.on(path, () => problem(status, 'control.not-found'));
    await start();
    expect(notifications.status).toBe('unsupported');
    expect(notifications.unread).toBe(0);
    expect(notifications.error).toBe('');
    // The core was updated.
    core.on(path, () => list(record('a')));
    await load();
    expect(notifications.status).toBe('loaded');
  });

  it('says why it couldn’t be read, and keeps what it had', async () => {
    await start();
    core.on(path, () => problem(500, 'control.failed', 'The disk is full'));
    await load();
    expect(notifications.error).toBe('The disk is full');
    expect(ids()).toEqual(['a']);
    core.on(path, () => list(record('b')));
    await load();
    expect(notifications.error).toBe('');
  });

  it('is forgotten at sign-out, and an answer under way with it', async () => {
    await start();
    const answers = byHand();
    void load();
    forgetNotifications();
    answers[0](list(record('b')));
    await settle();
    expect(ids()).toEqual([]);
    expect(notifications.status).toBe('waiting');
  });
});

describe('a config, as after a link was made or ended', () => {
  const theirs = record('b', { from: 'leto', core: 'core-2' });
  const config = async () => {
    FakeEventSource.last.send(envelope(6, { kind: 'config' }));
    await settle();
  };

  it('brings the other machine’s, and takes them away, with no word of reading', async () => {
    await start();
    const answers = byHand();
    await config();
    await vi.advanceTimersByTimeAsync(1000);
    expect(core.count(path)).toBe(2);
    expect(notifications.loading).toBe(false);
    answers[0](list(record('a'), theirs));
    await settle();
    expect(ids()).toEqual(['a', 'b']);
    expect(notifications.unread).toBe(2);
    await config();
    FakeEventSource.last.send(envelope(7, { kind: 'config' }));
    await vi.advanceTimersByTimeAsync(1000);
    answers[1](list(record('a')));
    await settle();
    expect(ids()).toEqual(['a']);
    expect(notifications.unread).toBe(1);
  });

  it('leaves read what was marked meanwhile', async () => {
    await start();
    const answers = byHand();
    await config();
    await vi.advanceTimersByTimeAsync(1000);
    expect(answers).toHaveLength(1);
    void markRead(['a']);
    answers[0](list(record('a'), theirs));
    await settle();
    expect(notifications.items.map((n) => n.read)).toEqual([true, false]);
  });

  it('is read for again after a failure, of which nothing is said', async () => {
    await start();
    core.on(path, () => problem(500, 'x', 'Broken'));
    await config();
    await vi.advanceTimersByTimeAsync(500);
    expect(core.count(path)).toBe(2);
    expect(notifications.error).toBe('');
    expect(ids()).toEqual(['a']);
    core.on(path, () => list(theirs));
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids()).toEqual(['b']);
  });
});

describe('untilAnswered', () => {
  it('waits through failures for the fetch that is answered', async () => {
    core.on(path, () => {
      throw new TypeError('no network');
    });
    await start(false);
    let done = false;
    void untilAnswered(new AbortController().signal).then(() => (done = true));
    await load();
    await settle();
    expect(done).toBe(false);
    core.on(path, () => list(record('a')));
    FakeEventSource.last.open();
    await settle();
    expect(done).toBe(true);
    expect(ids()).toEqual(['a']);
  });

  it('ends with its signal', async () => {
    const controller = new AbortController();
    const waiting = untilAnswered(controller.signal);
    controller.abort();
    await expect(waiting).resolves.toBeUndefined();
    await expect(untilAnswered(controller.signal)).resolves.toBeUndefined();
  });
});

describe('what is new', () => {
  const told: string[] = [];
  const c = (over: Partial<NotificationRecord> = {}) =>
    record('c', { created: '2026-12-31T10:00:00Z', ...over });
  const come = (seq: number, notification: NotificationRecord) =>
    FakeEventSource.last.send(envelope(seq, { kind: 'notification', notification }));

  beforeEach(async () => {
    told.length = 0;
    stops.push(startNotifications((n, { inState }) => told.push(`${n.id} ${n.read} ${inState}`)));
    stops.push(startState(createClient({ fetch: core.fetch }), { EventSource: FakeEventSource }));
    await settle();
    FakeEventSource.last.open();
    await settle();
  });

  it('is told of once, with the list up to date', () => {
    come(6, c());
    come(7, c({ delivered: 1 }));
    expect(told).toEqual(['c false false']);
  });

  it('is not what a fetch brought, though an envelope brings it again', async () => {
    come(6, record('a', { delivered: 1 }));
    core.on(path, () => list(c()));
    await load();
    come(7, c({ delivered: 1 }));
    expect(told).toEqual([]);
  });

  it('is told of as read when it was read before it came', () => {
    FakeEventSource.last.send(envelope(6, { kind: 'read', ids: ['c'] }));
    come(7, c());
    expect(told).toEqual(['c true false']);
  });

  it('is not one that a newer one has replaced', () => {
    come(6, c({ key: 'k' }));
    come(7, record('b', { key: 'k' }));
    expect(told).toEqual(['c false false']);
  });
});

describe('markRead', () => {
  it('takes what was read from the state’s count while the list isn’t loaded', async () => {
    byHand();
    core.on('GET /api/v1/state', () => json(state(5, { unread: 1 })));
    await start();
    expect(notifications.unread).toBe(1);
    await markRead(['a']);
    expect(notifications.unread).toBe(0);
    await markRead(['b']);
    expect(notifications.unread).toBe(0);
  });

  it('outlives the page, as the app leaves for Safari', async () => {
    const kept: unknown[] = [];
    const plain = core.fetch;
    core.fetch = (input, init) => {
      if (init?.method === 'POST') kept.push(init.keepalive);
      return plain(input, init);
    };
    await start();
    await markRead(['a']);
    expect(kept).toEqual([true]);
  });

  it('clears the dots at once and tells the core, once', async () => {
    core.on(path, () => list(record('a'), record('b')));
    await start();
    const done = markRead(['a']);
    expect(notifications.unread).toBe(1);
    await done;
    await markRead(['a']);
    expect(bodies()).toEqual([{ ids: ['a'] }]);
  });

  it('marks all that are listed, and none the person hasn’t been shown', async () => {
    core.on(path, () => list(record('a'), record('b')));
    await start();
    await markRead();
    expect(notifications.unread).toBe(0);
    await markRead();
    expect(bodies()).toEqual([{ ids: ['a', 'b'] }]);
  });

  it('tells the core of those it couldn’t once the stream is back, by ID', async () => {
    core.on(path, () => list(record('a'), record('b')));
    await start();
    core.on(reading, () => {
      throw new TypeError('no network');
    });
    await markRead();
    expect(notifications.unread).toBe(0);
    core.on(reading, () => new Response(null, { status: 204 }));
    FakeEventSource.last.drop();
    await vi.advanceTimersByTimeAsync(1000);
    FakeEventSource.last.open();
    await settle();
    expect(bodies()).toEqual([{ ids: ['a', 'b'] }, { ids: ['a', 'b'] }]);
    // The core's answer still said unread: read stays read.
    expect(notifications.unread).toBe(0);
    await load();
    FakeEventSource.last.send({ seq: 1, kind: 'reset' });
    await settle();
    expect(bodies()).toHaveLength(2);
  });

  it('doesn’t repeat what the core refuses', async () => {
    await start();
    core.on(reading, () => problem(400, 'control.bad-request'));
    await markRead(['a']);
    FakeEventSource.last.send({ seq: 1, kind: 'reset' });
    await settle();
    expect(bodies()).toHaveLength(1);
  });
});

describe('markOpen', () => {
  const mini = { kind: 'machine', name: 'mini' } as const;
  const pushed = { id: 'a', core: 'core-2', source: { kind: 'token', name: 'ci' } as const };
  const told = () =>
    core.calls.filter((c) => c.path.endsWith('/notifications/read')).map((c) => c.body);

  it('marks it at once, also while the list hasn’t come', async () => {
    byHand();
    await start();
    markOpen(pushed);
    await settle();
    expect(told()).toEqual(['{"ids":["a"]}']);
    expect(isKnownRead(pushed)).toBe(true);
  });

  it('marks nothing where the list has that ID for another', async () => {
    core.on(path, () => list(record('a')));
    await start();
    markOpen(pushed);
    await settle();
    expect(told()).toEqual([]);
    expect(notifications.unread).toBe(1);
    markOpen({ id: 'a', core: 'core-1', source: mini });
    await settle();
    expect(told()).toEqual(['{"ids":["a"]}']);
  });

  it('marks at once what an older version of the app showed, as its core isn’t known', async () => {
    byHand();
    await start();
    markOpen({ id: 'a' });
    await settle();
    expect(told()).toEqual(['{"ids":["a"]}']);
  });
});
