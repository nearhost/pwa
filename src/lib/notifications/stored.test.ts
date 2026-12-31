import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { parsePush } from './payload.js';
import { allStored, flags, forget, keep, setFlags, stored } from './stored.js';

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const note = (id: string, created = '2026-12-31T09:00:00Z', title = id) =>
  parsePush(JSON.stringify({ id, title, created }));

const minute = (m: number) => new Date(Date.UTC(2026, 11, 31, 9, m)).toISOString();

describe('kept notifications', () => {
  it('finds one by its ID', async () => {
    await keep(note('a'));
    expect(await stored('a')).toEqual(note('a'));
    expect(await stored('b')).toBeUndefined();
  });

  it('lists them newest first, by when they were made', async () => {
    await keep(note('middle', '2026-12-31T09:00:00Z'));
    // Later, though it sorts earlier as text.
    await keep(note('newest', '2026-12-31T08:00:00-02:00'));
    await keep(note('oldest', '2026-12-31T08:00:00Z'));
    expect((await allStored()).map((n) => n.id)).toEqual(['newest', 'middle', 'oldest']);
  });

  it('keeps the newest 100', async () => {
    // The oldest arrives last.
    for (let m = 100; m >= 0; m--) await keep(note(`n${m}`, minute(m)));
    const ids = (await allStored()).map((n) => n.id);
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe('n100');
    expect(ids.at(-1)).toBe('n1');
  });

  it('keeps one record for an ID', async () => {
    await keep(note('a', minute(0), 'first'));
    await keep(note('a', minute(1), 'second'));
    expect((await allStored()).map((n) => n.title)).toEqual(['second']);
  });
});

describe('flags', () => {
  it('starts as not wanted, opening directly', async () => {
    expect(await flags()).toEqual({ wanted: false, opens: 'direct' });
  });

  it('sets the ones given and keeps the rest', async () => {
    await setFlags({ opens: 'safari' });
    await setFlags({ wanted: true });
    expect(await flags()).toEqual({ wanted: true, opens: 'safari' });
    await setFlags({ wanted: false });
    expect(await flags()).toEqual({ wanted: false, opens: 'safari' });
  });
});

describe('forget', () => {
  it('empties both stores', async () => {
    await keep(note('a'));
    await setFlags({ wanted: true, opens: 'safari' });
    await forget();
    expect(await allStored()).toEqual([]);
    expect(await flags()).toEqual({ wanted: false, opens: 'direct' });
  });
});

describe('the database', () => {
  it('leaves no connection that blocks an upgrade or a delete', async () => {
    await keep(note('a'));
    await Promise.all([allStored(), flags(), stored('a'), setFlags({ wanted: true }), forget()]);
    let blocked = false;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('nearhost-notifications');
      request.onblocked = () => (blocked = true);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    expect(blocked).toBe(false);
  });

  it('is version 1 of nearhost-notifications, with items and flags', async () => {
    await keep(note('a'));
    const databases = await indexedDB.databases();
    expect(databases).toEqual([{ name: 'nearhost-notifications', version: 1 }]);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('nearhost-notifications');
      request.onsuccess = () => resolve(request.result);
    });
    expect([...db.objectStoreNames]).toEqual(['flags', 'items']);
    db.close();
  });
});
