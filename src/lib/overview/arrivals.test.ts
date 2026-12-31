import { describe, expect, it } from 'vitest';
import { Arrivals } from './arrivals.js';
import type { OpenedEntry } from './opened.js';

const entry = (key: string, opened: string, path = 'a.md'): OpenedEntry => ({
  key,
  kind: 'document',
  href: `/files/d/${key}/${path}`,
  path,
  title: path,
  inSentence: path,
  where: 'leto',
  requester: 'Claude Code',
  opened,
});

describe('Arrivals', () => {
  it('records the first read and says nothing', () => {
    const arrivals = new Arrivals();
    expect(arrivals.see([entry('T1', '2026-11-27T10:00:00Z')])).toBeUndefined();
  });

  it('returns a tree it had not seen', () => {
    const arrivals = new Arrivals();
    arrivals.see([entry('T1', '2026-11-27T10:00:00Z')]);
    const next = entry('T2', '2026-11-27T11:00:00Z', 'b.md');
    expect(arrivals.see([next, entry('T1', '2026-11-27T10:00:00Z')])).toEqual(next);
  });

  it('returns a newer document in a known tree', () => {
    const arrivals = new Arrivals();
    arrivals.see([entry('T1', '2026-11-27T10:00:00Z')]);
    const next = entry('T1', '2026-11-27T10:30:00Z', 'b.md');
    expect(arrivals.see([next])).toEqual(next);
  });

  it('says nothing for the same state twice', () => {
    const arrivals = new Arrivals();
    arrivals.see([entry('T1', '2026-11-27T10:00:00Z')]);
    const next = entry('T2', '2026-11-27T11:00:00Z');
    expect(arrivals.see([next])).toEqual(next);
    expect(arrivals.see([next])).toBeUndefined();
  });

  it('returns a collection that is shown again, though nothing else of it is new', () => {
    const shown = (opened: string): OpenedEntry => ({
      ...entry('C1', opened, ''),
      kind: 'collection',
      href: '/files/m/C1',
    });
    const arrivals = new Arrivals();
    arrivals.see([shown('2026-11-27T10:00:00Z')]);
    const again = shown('2026-11-27T10:00:01Z');
    expect(arrivals.see([again])).toEqual(again);
    expect(arrivals.see([again])).toBeUndefined();
  });

  it('returns the newest of two arrivals at once', () => {
    const arrivals = new Arrivals();
    arrivals.see([]);
    const older = entry('T1', '2026-11-27T10:00:00Z');
    const newer = entry('T2', '2026-11-27T11:00:00Z');
    expect(arrivals.see([older, newer])).toEqual(newer);
  });

  it('compares times, not strings', () => {
    const arrivals = new Arrivals();
    arrivals.see([entry('T1', '2026-11-27T10:00:00.5Z')]);
    expect(arrivals.see([entry('T1', '2026-11-27T10:00:00Z')])).toBeUndefined();
    expect(arrivals.see([entry('T1', '2026-11-27T10:00:00.25Z')])).toBeUndefined();
  });

  it('keeps what it saw when a tree drops out and comes back unchanged', () => {
    const arrivals = new Arrivals();
    arrivals.see([entry('T1', '2026-11-27T10:00:00Z')]);
    arrivals.see([]);
    expect(arrivals.see([entry('T1', '2026-11-27T10:00:00Z')])).toBeUndefined();
  });
});
