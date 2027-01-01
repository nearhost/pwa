import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '#lib/api/client.js';
import { envelope, FakeEventSource, fakeFetch, json, session, state } from '#lib/api/testing.js';
import type { NotificationRecord, State } from '#lib/api/types.js';
import { startState } from '#lib/state.svelte.js';
import {
  arrived,
  banners,
  dismiss,
  drawn,
  dropAnswered,
  onPage,
  fit,
  hold,
  opened,
  placeOf,
  startBanners,
} from './banners.svelte.js';
import { forgetNotifications, markRead, startNotifications } from './list.svelte.js';
import { push } from './push.svelte.js';

const path = 'GET /api/v1/notifications';
let core: ReturnType<typeof fakeFetch>;
let stops: (() => void)[] = [];
let page: EventTarget & {
  visibilityState: DocumentVisibilityState;
  querySelector: (selector: string) => unknown;
  querySelectorAll: () => unknown[];
  elementFromPoint: (x: number, y: number) => unknown;
};
/**
 * The rows of the list of all that wait, and what a request's page asks, by its selector:
 * where each one is on a screen that shows 65 to 600.
 */
let rows: Record<string, number>;
let seq: number;

const record = (id: string, over: Partial<NotificationRecord> = {}): NotificationRecord => ({
  id,
  title: id,
  priority: 'normal',
  source: { kind: 'machine', name: 'mini' },
  core: 'core-1',
  created: new Date().toISOString(),
  read: false,
  delivered: 0,
  reason: 'pending',
  ...over,
});
const request = (id: string) =>
  record(`request:${id}`, {
    source: { kind: 'nearhost', name: 'leto' },
    event: 'requests',
    priority: 'high',
    approval: id,
    link: `/approve/${id}`,
  });
const ids = () => banners.items.map((b) => b.n.id);
const shown = () =>
  core.calls
    .filter((c) => c.path.endsWith('/shown'))
    .map((c) => decodeURIComponent(c.path.split('/').at(-2)!));
const settle = () => vi.advanceTimersByTimeAsync(0);
/** The next frame is drawn, and what follows from that is done. */
const frame = () => vi.advanceTimersByTimeAsync(20);

function come(...all: NotificationRecord[]) {
  for (const n of all) {
    FakeEventSource.last.send(envelope(++seq, { kind: 'notification', notification: n }));
  }
}

/** They come, one by one, and the page puts what banners there are on the screen. */
async function show(...all: NotificationRecord[]) {
  for (const n of all) {
    come(n);
    for (const b of banners.items) drawn(b.n.id);
    await frame();
  }
}

function turn(visibility: DocumentVisibilityState) {
  page.visibilityState = visibility;
  page.dispatchEvent(new Event('visibilitychange'));
}
function goTo(address: string) {
  const { pathname, search } = new URL(address, 'https://leto.example.com');
  vi.stubGlobal('location', { pathname, search });
}
const hide = () => turn('hidden');

beforeEach(async () => {
  vi.useFakeTimers();
  FakeEventSource.reset();
  seq = 5;
  const all = () =>
    Object.entries(rows).map(([href, top]) => ({
      href,
      getAttribute: () => href,
      contains: (other: { href: string } | null) => other?.href === href,
      getBoundingClientRect: () => ({ top, bottom: top + 80, left: 20, right: 370, height: 80 }),
    }));
  page = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as const,
    querySelector: (selector: string) =>
      all().find((e) => selector.split(', ').includes(e.href)) ?? null,
    querySelectorAll: () => all(),
    elementFromPoint: (_x: number, y: number) => {
      const at = Object.entries(rows).find(([, top]) => y >= top && y < top + 80);
      return y < 65 || y >= 600 || !at ? null : { href: at[0] };
    },
  });
  rows = {};
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', new EventTarget());
  goTo('/');
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 16));
  core = fakeFetch();
  core.on('GET /api/v1/session', () => json(session()));
  core.on('GET /api/v1/state', () => json(state(seq)));
  core.on(path, () => json({ notifications: [record('old')], unread: 1 }));
  core.on('POST /api/v1/notifications/read', () => new Response(null, { status: 204 }));
  push.state = 'on';
  stops.push(
    startBanners(),
    startNotifications(arrived),
    startState(createClient({ fetch: core.fetch }), { EventSource: FakeEventSource }),
  );
  await settle();
  FakeEventSource.last.open();
  await settle();
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  forgetNotifications();
  push.state = 'loading';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a banner', () => {
  it('is raised by one that comes, not by those fetched', () => {
    expect(ids()).toEqual([]);
    come(record('a'));
    expect(ids()).toEqual(['a']);
  });

  it('is told of as shown only once it is drawn', async () => {
    come(record('a'));
    await frame();
    expect(shown()).toEqual([]);
    drawn('a');
    await settle();
    expect(shown()).toEqual([]);
    await frame();
    expect(shown()).toEqual(['a']);
    drawn('a');
    await frame();
    expect(shown()).toEqual(['a']);
  });

  it('is not told of, and goes, when the app is hidden before it is drawn', async () => {
    come(record('a'));
    drawn('a');
    hide();
    await frame();
    expect(shown()).toEqual([]);
    expect(ids()).toEqual([]);
  });

  it('is not told of, and goes, when the page has it too late, as after a freeze', async () => {
    come(record('a'));
    await vi.advanceTimersByTimeAsync(3_100);
    drawn('a');
    await frame();
    expect(shown()).toEqual([]);
    expect(ids()).toEqual([]);
  });

  it('stays, once shown, while the app is hidden', async () => {
    await show(record('a', { priority: 'high' }));
    hide();
    expect(ids()).toEqual(['a']);
  });

  it.each([
    ['low', { priority: 'low' }],
    ['read', { read: true }],
    ['muted everywhere', { reason: 'muted' }],
    ['minutes old', { created: '2020-01-01T00:00:00Z' }],
  ] as const)('is not raised by one that is %s', async (_, over) => {
    await show(record('a', over));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual([]);
  });

  it('is not raised by one read before it came', async () => {
    FakeEventSource.last.send(envelope(++seq, { kind: 'read', ids: ['a'] }));
    await show(record('a'));
    expect(ids()).toEqual([]);
  });

  it('is not raised for the other core’s, which comes as a push', async () => {
    await show(record('theirs', { core: 'core-2', from: 'mini', priority: 'high' }), record('own'));
    expect(ids()).toEqual(['own']);
    expect(shown()).toEqual(['own']);
  });

  it('gives way to a newer one of the other core’s about the same thing', async () => {
    await show(record('own', { key: 'disk' }));
    expect(ids()).toEqual(['own']);
    await show(record('theirs', { key: 'disk', core: 'core-2', from: 'mini' }));
    expect(ids()).toEqual([]);
  });

  it('is not raised without a subscription, hidden, or behind a dialog', async () => {
    push.state = 'off';
    await show(record('a'));
    push.state = 'on';
    page.querySelector = () => ({});
    await show(record('b'));
    page.querySelector = () => null;
    page.visibilityState = 'hidden';
    await show(record('c'));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual([]);
  });

  it('is not raised again by an update, nor once the list had it', async () => {
    await show(record('a'));
    dismiss('a');
    await show(record('a', { delivered: 1, reason: undefined }), record('old', { delivered: 1 }));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual(['a']);
  });

  it('after a reset, is raised only within the core’s three seconds', async () => {
    let answer!: (r: Response) => void;
    core.on('GET /api/v1/state', () => new Promise<Response>((r) => (answer = r)));
    core.on(path, () => new Promise<Response>(() => {}));
    FakeEventSource.last.send({ seq: 1, kind: 'reset' });
    await settle();
    seq = 1;
    come(record('late', { created: new Date(Date.now() - 5_000).toISOString() }), record('new'));
    expect(ids()).toEqual([]);
    answer(json(state(3)));
    await settle();
    expect(ids()).toEqual(['new']);
  });

  it('that waited here past the core’s three seconds is not raised, whatever the clocks say', async () => {
    let answer!: (r: Response) => void;
    core.on('GET /api/v1/state', () => new Promise<Response>((r) => (answer = r)));
    FakeEventSource.last.send(envelope(++seq, { kind: 'config' }));
    await settle();
    // The core's clock is ahead.
    come(record('a', { created: new Date(Date.now() + 60_000).toISOString() }));
    await vi.advanceTimersByTimeAsync(3_100);
    answer(json(state(seq)));
    await settle();
    expect(ids()).toEqual([]);
  });

  it('goes when it is read on another device, or here', async () => {
    await show(record('a', { priority: 'high' }), record('b', { priority: 'high' }));
    FakeEventSource.last.send(envelope(++seq, { kind: 'read', ids: ['a'] }));
    expect(ids()).toEqual(['b']);
    await markRead();
    expect(ids()).toEqual([]);
  });

  it('is marked read when opened, not when closed', async () => {
    const reads = () => core.calls.filter((c) => c.path.endsWith('/read')).map((c) => c.body);
    await show(record('a'), record('b'));
    dismiss('a');
    await settle();
    expect(reads()).toEqual([]);
    opened('b');
    await settle();
    expect(reads()).toEqual([JSON.stringify({ ids: ['b'] })]);
    expect(ids()).toEqual([]);
  });

  it('goes at sign-out', async () => {
    await show(record('a', { priority: 'high' }));
    forgetNotifications();
    expect(ids()).toEqual([]);
  });
});

describe('how long one stays', () => {
  it('is 8 seconds from when it is shown, and for high until it is closed', async () => {
    await show(record('b', { priority: 'high' }), record('a'));
    await vi.advanceTimersByTimeAsync(7_900);
    expect(ids()).toEqual(['b', 'a']);
    await vi.advanceTimersByTimeAsync(100);
    expect(ids()).toEqual(['b']);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(ids()).toEqual(['b']);
  });

  it('stands still while they are held', async () => {
    await show(record('a'));
    await vi.advanceTimersByTimeAsync(5_000);
    hold(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ids()).toEqual(['a']);
    hold(false);
    await vi.advanceTimersByTimeAsync(2_900);
    expect(ids()).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(100);
    expect(ids()).toEqual([]);
  });

  it('stands still while the app is hidden, as on a locked phone', async () => {
    await show(record('a'));
    hide();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ids()).toEqual(['a']);
    turn('visible');
    await vi.advanceTimersByTimeAsync(7_900);
    expect(ids()).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(100);
    expect(ids()).toEqual([]);
  });
});

describe('several', () => {
  /** What the page does as a banner comes back into view. */
  const back = async () => {
    for (const b of banners.items) drawn(b.n.id);
    await frame();
  };

  const high = { priority: 'high' } as const;

  it('are three at most: a normal one that is shown keeps its place from another', async () => {
    await show(record('n1'), record('h1', high), record('n2'));
    expect(ids()).toEqual(['h1', 'n1', 'n2']);
    // No place, so no /shown: the core pushes it.
    await show(record('n3'));
    expect(ids()).toEqual(['h1', 'n1', 'n2']);
    expect(shown()).toEqual(['n1', 'h1', 'n2']);
  });

  it('give way to a high one, and come back with the time they had left', async () => {
    await show(record('n1'), record('n2'), record('n3'));
    await vi.advanceTimersByTimeAsync(3_000);
    await show(record('h1', high));
    expect(ids()).toEqual(['h1', 'n1', 'n2']);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(ids()).toEqual(['h1', 'n3']);
    dismiss('h1');
    await back();
    expect(ids()).toEqual(['n3']);
    // Five of its eight seconds are left. The core is not told a second time.
    await vi.advanceTimersByTimeAsync(4_000);
    expect(ids()).toEqual(['n3']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ids()).toEqual([]);
    expect(shown()).toEqual(['n1', 'n2', 'n3', 'h1']);
  });

  it('never have a high one make way', async () => {
    await show(record('h1', high), record('h2', high), record('h3', high));
    await show(record('n'), record('h4', high));
    expect(ids()).toEqual(['h1', 'h2', 'h3']);
    expect(shown()).toEqual(['h1', 'h2', 'h3']);
  });

  it('are only as many as the page has room for', async () => {
    fit(1, true);
    await show(record('n1'), record('n2'));
    expect(ids()).toEqual(['n1']);
    await show(record('h', high));
    expect(ids()).toEqual(['h']);
    await vi.advanceTimersByTimeAsync(60_000);
    dismiss('h');
    expect(ids()).toEqual(['n1']);
    expect(shown()).toEqual(['n1', 'h']);
  });

  it('are not shown while they are out of sight, as behind the keyboard', async () => {
    await show(record('n'));
    fit(1, false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ids()).toEqual(['n']);
    dismiss('n');
    await show(record('h', high));
    expect(shown()).toEqual(['n']);
    await vi.advanceTimersByTimeAsync(3_000);
    // The core has pushed it.
    expect(ids()).toEqual([]);
  });

  it('are gone while a request is answered, and come back with the time they had left', async () => {
    await show(record('h', high), record('n'));
    await vi.advanceTimersByTimeAsync(5_000);
    for (const pathname of ['/approve/r1', '/change/shop', '/add/project', '/servers/box/edit']) {
      goTo(pathname);
      onPage(pathname, state(5));
      expect(ids()).toEqual([]);
      await show(record(`during ${pathname}`, high), record('h2', { key: 'k', ...high }));
      expect(ids()).toEqual([]);
      await vi.advanceTimersByTimeAsync(60_000);
    }
    goTo('/');
    onPage('/', state(5));
    expect(ids()).toEqual(['h', 'n']);
    await back();
    await vi.advanceTimersByTimeAsync(2_500);
    expect(ids()).toEqual(['h', 'n']);
    await vi.advanceTimersByTimeAsync(500);
    expect(ids()).toEqual(['h']);
    expect(shown()).toEqual(['h', 'n']);
  });

  it('leave the ones being read where they are', async () => {
    await show(record('n1'), record('n2'), record('n3'));
    hold(true);
    await show(record('n4'));
    expect(ids()).toEqual(['n1', 'n2', 'n3']);
  });

  it('about the same thing are one, in the older one’s place', async () => {
    await show(record('a1', { key: 'a', ...high }), record('b', high));
    const { key } = banners.items[0];
    await show(record('a2', { key: 'a' }));
    // After the high ones, as it isn't one.
    expect(ids()).toEqual(['b', 'a2']);
    expect(banners.items[1].key).toBe(key);
    expect(shown()).toEqual(['a1', 'b', 'a2']);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(ids()).toEqual(['b']);
  });

  it('about the same thing go when a newer one shows no banner', async () => {
    await show(record('down', { key: 'a', ...high }));
    await show(record('up', { key: 'a', priority: 'low' }));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual(['down']);
  });
});

describe('a request on the screen', () => {
  const waiting = (id: string) => state(5, { approvals: [{ id }] } as Partial<State>);
  async function asks(id: string) {
    core.on('GET /api/v1/state', () => json({ ...waiting(id), seq }));
    FakeEventSource.last.send(envelope(++seq, { kind: 'approval', approval: { id } }));
    await settle();
  }

  it('is told of as shown, without a banner', async () => {
    goTo('/approve/r1');
    rows = { '#request-title': 100 };
    await asks('r1');
    come(request('r1'));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual([]);
    await frame();
    expect(shown()).toEqual(['request:r1']);
    // Another request, which this page says nothing of.
    await show(request('r2'));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual(['request:r1']);
  });

  it.each([
    ['scrolled away', -40, undefined],
    ['behind the keyboard', 400, { offsetTop: 0, height: 420, offsetLeft: 0, width: 390 }],
    ['above what is in sight', 100, { offsetTop: 150, height: 420, offsetLeft: 0, width: 390 }],
    ['left of what is in sight', 100, { offsetTop: 0, height: 600, offsetLeft: 60, width: 330 }],
    ['right of what is in sight', 100, { offsetTop: 0, height: 600, offsetLeft: 0, width: 330 }],
  ])('is not told of while its page’s heading is %s', async (_, top, visualViewport) => {
    goTo('/approve/r1');
    vi.stubGlobal('window', Object.assign(new EventTarget(), { visualViewport }));
    rows = { '#request-title': top };
    await asks('r1');
    come(request('r1'));
    await frame();
    expect(ids()).toEqual([]);
    expect(shown()).toEqual([]);
  });

  it('is told of as shown on the form its proposal is open in', async () => {
    rows = { '[data-proposal-banner]': 150 };
    await asks('r1');
    goTo('/add/project?proposal=r1');
    await show(request('r1'), request('r2'));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual(['request:r1']);
    // The form alone says nothing of it, nor does one scrolled down.
    goTo('/add/project');
    await show({ ...request('r1'), id: 'plain' });
    goTo('/add/project?proposal=r1');
    rows = { '[data-proposal-banner]': -100 };
    await show({ ...request('r1'), id: 'scrolled' });
    expect(shown()).toEqual(['request:r1']);
  });

  it('in the list of all has a banner when its row is partly beside what is in sight', async () => {
    const visualViewport = { offsetTop: 0, height: 600, offsetLeft: 100, width: 200 };
    vi.stubGlobal('window', Object.assign(new EventTarget(), { visualViewport }));
    goTo('/waiting');
    rows = { '/approve/r1': 200 };
    await asks('r1');
    come(request('r1'));
    await frame();
    expect(ids()).toEqual(['request:r1']);
    expect(shown()).toEqual([]);
  });

  it('in the list of all is told of as shown when its row is in view', async () => {
    goTo('/waiting');
    rows = { '/approve/r1': 200 };
    await asks('r1');
    await show(request('r1'));
    expect(ids()).toEqual([]);
    expect(shown()).toEqual(['request:r1']);
  });

  it.each([
    ['below the fold', 580],
    ['under the header', 30],
    ['not there', undefined],
  ])('in the list of all has a banner when its row is %s', async (_, top) => {
    goTo('/waiting');
    if (top !== undefined) rows = { '/approve/r1': top };
    await asks('r1');
    come(request('r1'));
    await frame();
    expect(ids()).toEqual(['request:r1']);
    expect(shown()).toEqual([]);
    drawn('request:r1');
    await frame();
    expect(shown()).toEqual(['request:r1']);
    // As the page of the list opens, or the list changes.
    onPage('/waiting', waiting('r1'));
    await frame();
    expect(ids()).toEqual(['request:r1']);
    rows = { '/approve/r1': 300 };
    onPage('/waiting', waiting('r1'));
    await frame();
    expect(ids()).toEqual([]);
  });

  it('is not told of when the app is hidden before the next frame', async () => {
    goTo('/waiting');
    rows = { '/approve/r1': 200 };
    await asks('r1');
    come(request('r1'));
    hide();
    await frame();
    expect(shown()).toEqual([]);
  });

  it('is its own page or the list of all, once the state has it', () => {
    const n = request('r1');
    expect(placeOf(n, '/approve/r1', waiting('r1'))).toBe('page');
    expect(placeOf(n, '/waiting', waiting('r1'))).toBe('list');
    expect(placeOf(n, '/approve/r1?from=push', waiting('r1'))).toBe('page');
    expect(placeOf(n, '/waiting?from=push', waiting('r1'))).toBe('list');
    expect(placeOf(n, '/add/project?server=box&proposal=r1', waiting('r1'))).toBe('page');
    expect(placeOf(n, '/add/project?proposal=r2', waiting('r1'))).toBeUndefined();
    expect(placeOf(n, '/approve/r2', waiting('r1'))).toBeUndefined();
    expect(placeOf(n, '/', waiting('r1'))).toBeUndefined();
    expect(placeOf(n, '/waiting', state(5))).toBeUndefined();
    expect(placeOf(n, '/waiting', undefined)).toBeUndefined();
    expect(placeOf(record('a'), '/waiting', waiting('r1'))).toBeUndefined();
  });

  it('is a project’s change too', () => {
    const n = record('c', { event: 'requests', link: '/change/shop' });
    const pending = state(5, { projects: { shop: { Pending: {} } } } as unknown as Partial<State>);
    expect(placeOf(n, '/change/shop', pending)).toBe('page');
    expect(placeOf(n, '/waiting', pending)).toBe('list');
    expect(placeOf(n, '/change/blog', pending)).toBeUndefined();
    expect(placeOf(n, '/change/shop', state(5))).toBeUndefined();
  });

  it('takes its banner away once it is answered', async () => {
    await show(request('r1'), request('r2'), record('a'));
    dropAnswered(new Set(['r2']));
    expect(ids()).toEqual(['request:r2', 'a']);
  });
});
