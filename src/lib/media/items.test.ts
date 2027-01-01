import { expect, it } from 'vitest';
import type { Collection } from '#lib/files/model.js';
import { itemAt, itemsOf } from './items.js';

const file = (Name: string, Caption = '', Path = `/a/${Name}`) => ({
  Name,
  Caption,
  Path,
  Kind: 'image' as const,
});
const set = (...Files: Collection['Files']): Collection => ({
  ID: 'C1',
  Server: 'local',
  Requester: 'codex',
  Title: '',
  Files,
  Opened: '2026-11-27T14:20:00Z',
});

it('a file has the same key in another order, and two of one path have their own', () => {
  const [a, b] = [file('a.png', 'One'), file('b.png')];
  const [first, second] = itemsOf(set(a, b));
  expect([first.called, second.called]).toEqual(['One', 'b.png']);
  expect(itemsOf(set(b, a)).map((t) => t.key)).toEqual([second.key, first.key]);
  expect(new Set(itemsOf(set(a, a)).map((t) => t.key)).size).toBe(2);
});

it('an address names a file by its number from 1, written plainly', () => {
  const items = itemsOf(set(file('a.png'), file('b.png')));
  expect(itemAt(items, '2')).toBe(items[1]);
  for (const n of ['', '0', '3', 'x', '01', '1.0', '-1', '1e0', ' 1'])
    expect(itemAt(items, n)).toBeUndefined();
});
