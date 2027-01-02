import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePush, shown } from './payload.js';
import { flags, keep, type Flags } from './stored.js';
import { createClient } from '#lib/api/client.js';
import { fakeFetch, json, problem, session } from '#lib/api/testing.js';
import { onPush, onTap, tapTarget, tellRead } from './worker.js';

vi.mock('./stored.js', () => ({ keep: vi.fn(), flags: vi.fn() }));

const external = 'https://example.com/run/1';

beforeEach(() => {
  vi.mocked(keep).mockReset().mockResolvedValue();
  vi.mocked(flags).mockReset().mockResolvedValue({ wanted: true, opens: 'direct' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('tapTarget', () => {
  it.each<[string, { link?: string; cut?: boolean }, string, string]>([
    ['an app path', { link: '/approve/a1' }, '/approve/a1', '/approve/a1'],
    ['a cut app path', { link: '/approve/a1', cut: true }, '/approve/a1', '/approve/a1'],
    ['an external link', { link: external }, external, '/notifications?open=n1&go'],
    ['a cut external link', { link: external, cut: true }, external, '/notifications?open=n1&go'],
    ['no link', {}, '/notifications?open=n1', '/notifications?open=n1'],
    ['a link left out', { cut: true }, '/notifications?open=n1&go', '/notifications?open=n1&go'],
    [
      'a script',
      { link: 'javascript:alert(1)' },
      '/notifications?open=n1',
      '/notifications?open=n1',
    ],
    [
      'another host as a path',
      { link: '//evil.dev' },
      '/notifications?open=n1',
      '/notifications?open=n1',
    ],
  ])('sends %s on', (_, n, direct, safari) => {
    expect(tapTarget({ id: 'n1', ...n }, 'direct')).toBe(direct);
    expect(tapTarget({ id: 'n1', ...n }, 'safari')).toBe(safari);
  });

  it('encodes the ID', () => {
    expect(tapTarget({ id: 'a&go#b' }, 'safari')).toBe('/notifications?open=a%26go%23b');
    expect(tapTarget({ id: 'a', core: 'c&go' }, 'safari')).toBe(
      '/notifications?open=a&core=c%26go',
    );
  });
});

const payload = {
  v: 1,
  id: 'n1',
  title: 'Backup failed',
  body: 'backup exited 1',
  link: external,
  source: { kind: 'machine', name: 'mini' },
  core: 'core-1',
  created: '2026-12-31T09:00:00Z',
};
const text = JSON.stringify(payload);

const registration = () => ({
  showNotification: vi.fn<ServiceWorkerRegistration['showNotification']>().mockResolvedValue(),
});

describe('onPush', () => {
  it('shows the notification, then keeps it', async () => {
    const r = registration();
    await onPush(text, r);
    const { title, options } = shown(parsePush(text));
    expect(r.showNotification.mock.calls).toEqual([[title, options]]);
    expect(keep).toHaveBeenCalledExactlyOnceWith(parsePush(text));
    expect(r.showNotification.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(keep).mock.invocationCallOrder[0],
    );
  });

  it.each([new Error('full'), null])('shows it when keep rejects with %s', async (reason) => {
    vi.mocked(keep).mockRejectedValue(reason);
    const r = registration();
    await expect(onPush(text, r)).resolves.toBeUndefined();
    expect(r.showNotification).toHaveBeenCalledOnce();
  });

  it('shows it at once, and gives up on a keep that never settles', async () => {
    vi.useFakeTimers();
    vi.mocked(keep).mockReturnValue(new Promise(() => {}));
    const r = registration();
    let done = false;
    void onPush(text, r).then(() => (done = true));
    expect(r.showNotification).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('keeps it while showing is still going on', async () => {
    const r = registration();
    r.showNotification.mockReturnValue(new Promise(() => {}));
    void onPush(text, r);
    expect(keep).toHaveBeenCalledOnce();
  });

  it('shows the plain title when the options are refused', async () => {
    const r = registration();
    r.showNotification.mockRejectedValueOnce(new TypeError('renotify'));
    await onPush(text, r);
    expect(r.showNotification).toHaveBeenCalledTimes(2);
    expect(r.showNotification.mock.calls[1]).toEqual(['Backup failed']);
    expect(keep).toHaveBeenCalledOnce();
  });

  it('keeps it even when nothing can be shown, and says so', async () => {
    const r = registration();
    r.showNotification.mockRejectedValue(new TypeError('denied'));
    await expect(onPush(text, r)).rejects.toThrow('denied');
    expect(keep).toHaveBeenCalledOnce();
  });

  it('still waits for the write when nothing can be shown', async () => {
    vi.useFakeTimers();
    vi.mocked(keep).mockReturnValue(new Promise((resolve) => setTimeout(resolve, 100)));
    const r = registration();
    r.showNotification.mockRejectedValue(new TypeError('denied'));
    let outcome = 'waiting';
    void onPush(text, r).catch(() => (outcome = 'rejected'));
    await vi.advanceTimersByTimeAsync(99);
    expect(outcome).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe('rejected');
  });

  it('shows something for a push with no data', async () => {
    const r = registration();
    await onPush(undefined, r);
    expect(r.showNotification.mock.calls[0][0]).toBe('Nearhost has a notification');
  });
});

describe('onTap', () => {
  const tapped = (data: unknown) => ({ data, close: vi.fn() });
  const opener = () => vi.fn<(url: string) => Promise<unknown>>().mockResolvedValue(null);

  async function opens(data: unknown): Promise<string[]> {
    const open = opener();
    await onTap(tapped(data), open, async () => {});
    return open.mock.calls.map(([url]) => url);
  }

  const wants = (opens: Flags['opens']) =>
    vi.mocked(flags).mockResolvedValue({ wanted: true, opens });

  it('closes the notification and opens the target', async () => {
    const n = tapped(shown(parsePush(text)).options.data);
    const open = opener();
    await onTap(n, open, async () => {});
    expect(n.close).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledExactlyOnceWith(external);
  });

  it('goes to the other core’s address as to any other site, and names the core', async () => {
    const link = 'https://nearhost.mini.example.dev/approve/a1';
    const { data } = shown(parsePush(JSON.stringify({ id: 'n1', core: 'core-2', link }))).options;
    wants('direct');
    expect(await opens(data)).toEqual([link]);
    wants('safari');
    expect(await opens(data)).toEqual(['/notifications?open=n1&core=core-2&go']);
  });

  it('tells of no reading where the page it opens does', async () => {
    const read = vi.fn(async () => {});
    wants('safari');
    await onTap(tapped({ id: 'n1', core: 'core-2', link: external }), opener(), read);
    await onTap(tapped({ id: 'n1', core: 'core-2' }), opener(), read);
    expect(read).not.toHaveBeenCalled();
  });

  it('goes by way of the notifications page where links leave by Safari', async () => {
    wants('safari');
    expect(await opens({ id: 'n1', link: external })).toEqual(['/notifications?open=n1&go']);
  });

  it('asks the page for a link left out of the push', async () => {
    const data = shown(parsePush('{"id":"n1","cut":true}')).options.data;
    expect(await opens(data)).toEqual(['/notifications?open=n1&go']);
  });

  it.each([new Error('blocked'), null])(
    'takes the way that works everywhere when the flags fail with %s',
    async (reason) => {
      vi.mocked(flags).mockRejectedValue(reason);
      expect(await opens({ id: 'n1', link: external })).toEqual(['/notifications?open=n1&go']);
      expect(await opens({ id: 'n1', link: '/approve/a1' })).toEqual(['/approve/a1']);
      expect(await opens({ id: 'n1' })).toEqual(['/notifications?open=n1']);
    },
  );

  it('waits half a second for the flags, no longer', async () => {
    vi.useFakeTimers();
    vi.mocked(flags).mockReturnValue(new Promise(() => {}));
    const open = opener();
    void onTap(tapped({ id: 'n1', link: external }), open, async () => {});
    await vi.advanceTimersByTimeAsync(499);
    expect(open).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(open).toHaveBeenCalledExactlyOnceWith('/notifications?open=n1&go');
  });

  // A tap may only open a window for a moment, in Firefox a second, so nothing that needs no
  // flags waits for them.
  it.each([
    ['an app path', { id: 'n1', link: '/approve/a1' }, '/approve/a1'],
    ['no link', { id: 'n1' }, '/notifications?open=n1'],
    ['a link left out', { id: 'n1', cut: true }, '/notifications?open=n1&go'],
    ['a link it won’t open', { id: 'n1', link: '//evil.dev' }, '/notifications?open=n1'],
  ])('opens %s without reading the flags', async (_, data, target) => {
    vi.mocked(flags).mockReturnValue(new Promise(() => {}));
    expect(await opens(data)).toEqual([target]);
    expect(flags).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 'n1', {}, { id: 7 }, { id: '' }, { link: external }])(
    'opens the list for the data %j',
    async (data) => {
      expect(await opens(data)).toEqual(['/notifications']);
    },
  );

  it('ignores a link and a cut of the wrong type', async () => {
    expect(await opens({ id: 'n1', link: 7, cut: 'yes' })).toEqual(['/notifications?open=n1']);
  });
});

describe('a tapped one is read', () => {
  async function told(data: unknown, open = () => Promise.resolve<unknown>(null)) {
    const read = vi.fn<(id: string) => Promise<void>>().mockResolvedValue();
    await onTap({ data, close: vi.fn() }, open, read).catch(() => {});
    return read.mock.calls.map(([id]) => id);
  }

  it.each([
    ['a page of the app', '/approve/a1'],
    ['another site', external],
    ['the page of another one', '/notifications?open=n2'],
  ])('by the worker when it leads to %s', async (_, link) => {
    expect(await told({ id: 'n1', link })).toEqual(['n1']);
  });

  it('by its own page when it leads there', async () => {
    expect(await told({ id: 'n1' })).toEqual([]);
    expect(await told({ id: 'n1', cut: true })).toEqual([]);
    vi.mocked(flags).mockResolvedValue({ wanted: true, opens: 'safari' });
    expect(await told({ id: 'n1', link: external })).toEqual([]);
  });

  it('not when nothing could be opened', async () => {
    const link = '/approve/a1';
    expect(await told({ id: 'n1', link }, () => Promise.reject(new Error('late')))).toEqual([]);
  });
});

describe('tellRead', () => {
  const path = 'POST /api/v1/notifications/read';
  const core = () => {
    const f = fakeFetch();
    f.on('GET /api/v1/session', () => json(session()));
    f.on(path, () => new Response(null, { status: 204 }));
    return f;
  };
  const tell = async (f: ReturnType<typeof fakeFetch>) => {
    vi.useFakeTimers();
    const telling = tellRead('n1', () => createClient({ fetch: f.fetch }));
    await vi.advanceTimersByTimeAsync(60_000);
    await telling;
  };

  it('tells the core', async () => {
    const f = core();
    await tell(f);
    expect(f.count(path)).toBe(1);
    expect(f.calls.at(-1)?.body).toBe('{"ids":["n1"]}');
  });

  it('tries again while the network is still waking', async () => {
    const f = core();
    let tries = 0;
    f.on('GET /api/v1/session', () => {
      if (++tries === 1) throw new TypeError('Failed to fetch');
      if (tries === 2) return new Promise(() => {});
      return json(session());
    });
    await tell(f);
    expect(f.count(path)).toBe(1);
  });

  it('gives up when the core refuses, or doesn’t answer in all that time', async () => {
    const f = core();
    f.on('GET /api/v1/session', () => problem(401, 'proxy.api-sign-in'));
    await tell(f);
    expect(f.calls).toHaveLength(1);
    f.on('GET /api/v1/session', () => new Promise(() => {}));
    await tell(f);
    expect(f.count(path)).toBe(0);
  });
});

describe('a link to the notifications page', () => {
  it('loses its go: the tap names no other notification’s site', () => {
    expect(tapTarget({ id: 'A', link: '/notifications?open=B&go' }, 'safari')).toBe(
      '/notifications?open=B',
    );
  });
});
