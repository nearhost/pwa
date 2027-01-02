import { describe, expect, it } from 'vitest';
import type { Envelope, NotificationRecord } from '#lib/api/types.js';
import { envelope } from '#lib/api/testing.js';
import { parsePush } from './payload.js';
import {
  ageLabel,
  applied,
  compareCreated,
  emptyHistory,
  fetched,
  isAnothers,
  isMuted,
  isRead,
  markedRead,
  whenLabel,
  withStored,
  type History,
} from './model.js';

const at = (minute: number, rest = ':00Z') =>
  `2026-12-31T09:${String(minute).padStart(2, '0')}${rest}`;

const record = (id: string, minute: number, over: Partial<NotificationRecord> = {}) =>
  ({
    id,
    title: id,
    priority: 'normal',
    source: { kind: 'machine', name: 'mini' },
    core: 'core-1',
    created: at(minute),
    read: false,
    delivered: 0,
    ...over,
  }) satisfies NotificationRecord;

const came = (n: NotificationRecord) => envelope(1, { kind: 'notification', notification: n });
const wasRead = (...ids: string[]) => envelope(1, { kind: 'read', ids });
const after = (h: History, ...envelopes: Envelope[]) => envelopes.reduce(applied, h);
const ids = (h: History) => h.items.map((n) => n.id);
const unread = (h: History) => h.items.filter((n) => !n.read).map((n) => n.id);

describe('compareCreated', () => {
  it('goes by the time, to the nanosecond and across zones', () => {
    expect(compareCreated(at(2), at(1))).toBeGreaterThan(0);
    expect(compareCreated(at(1, ':00.1Z'), at(1, ':00.12Z'))).toBeLessThan(0);
    expect(compareCreated(at(1, ':00.123456789Z'), at(1, ':00.123456788Z'))).toBeGreaterThan(0);
    expect(compareCreated('2026-12-31T12:01:00+03:00', at(1))).toBe(0);
  });
});

describe('isMuted', () => {
  const mini = { kind: 'machine', name: 'mini' } as const;
  const plain = record('a', 1);
  const backup = record('b', 1, { app: 'backup' });

  it('goes by the source and the app, or all of the source', () => {
    const app = { off: [], muted: [{ source: mini, app: 'backup' }] };
    expect(isMuted(app, backup)).toBe(true);
    expect(isMuted(app, plain)).toBe(false);
    const none = { off: [], muted: [{ source: mini }] };
    expect(isMuted(none, plain)).toBe(true);
    expect(isMuted(none, backup)).toBe(false);
    const all = { off: [], muted: [{ source: mini, all: true }] };
    expect(isMuted(all, backup)).toBe(true);
    const token = { ...plain, source: { kind: 'token', name: 'mini' } } as const;
    expect(isMuted(all, token)).toBe(false);
  });

  it('goes by the rows of Nearhost’s own events', () => {
    const off = { off: ['problems' as const], muted: [] };
    expect(isMuted(off, record('a', 1, { event: 'problems' }))).toBe(true);
    expect(isMuted(off, record('a', 1, { event: 'requests' }))).toBe(false);
    expect(isMuted(off, plain)).toBe(false);
    expect(isMuted(undefined, plain)).toBe(false);
  });
});

describe('applied', () => {
  it('lists newest first, in whatever order they come', () => {
    const h = after(emptyHistory, came(record('b', 2)), came(record('c', 3)), came(record('a', 1)));
    expect(ids(h)).toEqual(['c', 'b', 'a']);
  });

  it('takes a repeated ID as an update', () => {
    const h = after(
      emptyHistory,
      came(record('a', 1, { reason: 'pending' })),
      came(record('b', 2)),
      came(record('a', 1, { delivered: 2 })),
    );
    expect(ids(h)).toEqual(['b', 'a']);
    expect(h.items[1].delivered).toBe(2);
    expect(h.items[1]).not.toHaveProperty('reason');
  });

  it('keeps the newest of a source, app and key, even when an older one comes after it', () => {
    const down = record('down', 1, { app: 'watch', key: 'site' });
    const up = record('up', 2, { app: 'watch', key: 'site' });
    expect(ids(after(emptyHistory, came(down), came(up)))).toEqual(['up']);
    expect(ids(after(emptyHistory, came(up), came(down)))).toEqual(['up']);
  });

  it('replaces nothing without a key, nor of another source, app or key', () => {
    const h = after(
      emptyHistory,
      came(record('1', 1)),
      came(record('2', 2)),
      came(record('3', 3, { key: 'k' })),
      came(record('4', 4, { key: 'k', app: 'a' })),
      came(record('5', 5, { key: 'l' })),
      came(record('6', 6, { key: 'k', source: { kind: 'token', name: 'mini' } })),
      came(record('7', 7, { key: 'k', source: { kind: 'machine', name: 'leto' } })),
    );
    expect(h.items).toHaveLength(7);
  });

  it('never makes one that was read unread', () => {
    const h = after(emptyHistory, came(record('a', 1)), wasRead('a'), came(record('a', 1)));
    expect(unread(h)).toEqual([]);
    const known = after(
      emptyHistory,
      came(record('b', 1, { read: true })),
      came(record('b', 1, { read: false })),
    );
    expect(unread(known)).toEqual([]);
  });

  it('remembers the IDs read before they came', () => {
    const h = after(emptyHistory, wasRead('later', 'never'), came(record('later', 1)));
    expect(unread(h)).toEqual([]);
  });

  it('leaves the rest of the stream alone', () => {
    const h = after(emptyHistory, came(record('a', 1)));
    expect(applied(h, envelope(2, { kind: 'config' }))).toBe(h);
  });
});

describe('fetched', () => {
  it('takes the answer as the new list, and keeps as read what is known to be', () => {
    const before = after(emptyHistory, came(record('gone', 1)), came(record('a', 2)), wasRead('a'));
    const h = fetched(before, [record('b', 3), record('a', 2)], []);
    expect(ids(h)).toEqual(['b', 'a']);
    expect(unread(h)).toEqual(['b']);
  });

  it('applies what came while it waited after it', () => {
    const h = fetched(
      emptyHistory,
      [record('b', 2), record('a', 1, { key: 'k' })],
      [came(record('c', 3, { key: 'k' })), wasRead('b')],
    );
    expect(ids(h)).toEqual(['c', 'b']);
    expect(unread(h)).toEqual(['c']);
  });

  it('remembers what the answer says is read', () => {
    const h = fetched(emptyHistory, [record('a', 1, { read: true })], [came(record('a', 1))]);
    expect(unread(h)).toEqual([]);
  });
});

describe('markedRead', () => {
  it('clears those named and no other', () => {
    const h = after(emptyHistory, came(record('a', 1)), came(record('b', 2)));
    expect(unread(markedRead(h, ['a']))).toEqual(['b']);
  });
});

describe('withStored', () => {
  const push = (id: string, minute: number, over: object = {}) =>
    parsePush(
      JSON.stringify({
        id,
        title: `${id} pushed`,
        source: { kind: 'machine', name: 'mini' },
        created: at(minute),
        ...over,
      }),
    );

  it('adds those the core’s list lacks, the core’s own text first', () => {
    const h = after(emptyHistory, came(record('a', 1)), wasRead('c'));
    const all = withStored(h, [push('c', 3), push('b', 2), push('a', 1)]);
    expect(all.map((n) => n.title)).toEqual(['c pushed', 'b pushed', 'a']);
    // Whether a stored one was read isn't known, unless its ID is.
    expect(all.map((n) => n.read)).toEqual([true, undefined, false]);
  });

  it('shows the newest of a key alone', () => {
    const all = withStored(emptyHistory, [
      push('down', 1, { key: 'k' }),
      push('up', 2, { key: 'k' }),
    ]);
    expect(all.map((n) => n.id)).toEqual(['up']);
  });

  it('keeps those of two cores apart, though they have one ID', () => {
    const h = after(emptyHistory, came(record('a', 1, { read: true })));
    const source = { kind: 'machine', name: 'apollo' } as const;
    const all = withStored(h, [
      push('a', 3, { core: 'core-3', source: { kind: 'token', name: 'ci' } }),
      push('a', 2, { core: 'core-2', source }),
      push('a', 1),
    ]);
    expect(all.map((n) => [n.core, n.title])).toEqual([
      ['core-3', 'a pushed'],
      ['core-2', 'a pushed'],
      ['core-1', 'a'],
    ]);
    // That the listed one was read says nothing of them.
    expect(all.map((n) => n.read)).toEqual([undefined, undefined, true]);
  });

  it('takes one that both cores were sent by one sender for the same', () => {
    const h = after(emptyHistory, came(record('a', 1)));
    expect(withStored(h, [push('a', 2, { core: 'core-2' })]).map((n) => n.title)).toEqual(['a']);
  });
});

describe('a push of which the list has the ID', () => {
  const h = after(emptyHistory, came(record('a', 1)), wasRead('a', 'gone'));
  const mini = { kind: 'machine', name: 'mini' } as const;
  const ci = { kind: 'token', name: 'ci' } as const;
  it.each([
    ['the core’s own', { id: 'a', core: 'core-1', source: mini }, true],
    ['one sent to both', { id: 'a', core: 'core-2', source: mini }, true],
    ['another of the other core', { id: 'a', core: 'core-2', source: ci }, false],
    ['one an older version of the app showed', { id: 'a' }, true],
    ['one no longer listed', { id: 'gone', core: 'core-2', source: ci }, true],
  ])('is read with it: %s', (_, n, read) => {
    expect(isRead(h, n)).toBe(read);
    expect(isAnothers(h, n)).toBe(!read);
  });

  it('is not read for its ID alone', () => {
    expect(isRead(emptyHistory, { id: 'a' })).toBe(false);
  });
});

describe('ageLabel', () => {
  const now = new Date(2026, 11, 31, 12, 0, 0);
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  it.each([
    [0, 'now'],
    [0.9, 'now'],
    // The machine's clock is a little ahead of this device's.
    [-3, 'now'],
    [1, '1 min ago'],
    [59, '59 min ago'],
    [60, '11:00'],
    [170, '09:10'],
    [24 * 60, '30 Dec'],
  ])('%s min ago is %s', (minutes, label) => expect(ageLabel(ago(minutes), now)).toBe(label));

  it('is empty for no time', () => expect(ageLabel('', now)).toBe(''));
});

describe('whenLabel', () => {
  const now = new Date(2026, 11, 31, 12, 0, 0);
  it.each([
    [new Date(2026, 11, 31, 2, 52), '02:52'],
    [new Date(2026, 11, 30, 14, 5), '30 Dec, 14:05'],
    [new Date(2025, 11, 30, 14, 5), '30 Dec 2025, 14:05'],
  ])('%s is %s', (at, label) => expect(whenLabel(at.toISOString(), now)).toBe(label));

  it('is empty for no time', () => expect(whenLabel('', now)).toBe(''));
});

describe('the set of read IDs', () => {
  it('is another one only when an ID joins it', () => {
    const one = markedRead(emptyHistory, ['a']);
    expect(markedRead(one, ['a']).read).toBe(one.read);
    expect(applied(one, envelope(1, { kind: 'read', ids: ['a'] })).read).toBe(one.read);
    expect([...markedRead(one, ['b']).read]).toEqual(['a', 'b']);
  });
});
