import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePush } from './payload.js';
import { allStored, flags, forget, keep, setFlags, stored } from './stored.js';

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  await setFlags({ wanted: true });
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

  it('keeps the newest 100 of those kept at once', async () => {
    for (let m = 0; m < 100; m++) await keep(note(`n${m}`, minute(m)));
    // Ten newer ones and one older than all, together.
    const added = [-1, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109];
    await Promise.all(added.map((m) => keep(note(`n${m}`, minute(m)))));
    const ids = (await allStored()).map((n) => n.id);
    expect(ids).toEqual(Array.from({ length: 100 }, (_, i) => `n${109 - i}`));
  });

  it.each(['turned off', 'signed out'])('keeps none that comes once %s', async (how) => {
    await keep(note('a'));
    await (how === 'signed out' ? forget() : setFlags({ wanted: false }));
    await keep(note('late'));
    expect((await allStored()).map((n) => n.id)).toEqual(how === 'signed out' ? [] : ['a']);
  });

  it('keeps none that comes as it is signed out', async () => {
    await Promise.all([keep(note('a')), forget(), keep(note('b'))]);
    expect(await allStored()).toEqual([]);
  });

  it('keeps one record for an ID', async () => {
    await keep(note('a', minute(0), 'first'));
    await keep(note('a', minute(1), 'second'));
    expect((await allStored()).map((n) => n.title)).toEqual(['second']);
  });

  it('keeps those of two cores apart, though they have one ID', async () => {
    const of = (core: string, title: string) =>
      parsePush(JSON.stringify({ id: 'a', core, title, created: minute(0) }));
    await keep(of('core-1', 'first'));
    await keep(of('core-2', 'second'));
    await keep(of('core-2', 'third'));
    expect(await stored('a', 'core-1')).toEqual(of('core-1', 'first'));
    expect(await stored('a', 'core-2')).toEqual(of('core-2', 'third'));
    expect(await stored('a', 'core-3')).toBeUndefined();
    expect((await allStored()).map((n) => [n.id, n.title]).sort()).toEqual([
      ['a', 'first'],
      ['a', 'third'],
    ]);
  });

  it('still finds one that an older version of the app kept', async () => {
    const old = { ...note('a'), core: 'core-1' };
    await keep(note('makes the stores'));
    await new Promise<void>((resolve) => {
      const request = indexedDB.open('nearhost-notifications');
      request.onsuccess = () => {
        const tx = request.result.transaction('items', 'readwrite');
        tx.objectStore('items').put(old);
        tx.oncomplete = () => {
          request.result.close();
          resolve();
        };
      };
    });
    expect(await stored('a', 'core-1')).toEqual(old);
    expect(await stored('a')).toEqual(old);
    expect(await stored('a', 'core-2')).toBeUndefined();
  });
});

describe('flags', () => {
  it('starts without a choice, opening as works everywhere', async () => {
    await forget();
    expect(await flags()).toEqual({ wanted: undefined, opens: 'safari' });
  });

  it('sets the ones given and keeps the rest', async () => {
    await setFlags({ opens: 'direct' });
    await setFlags({ wanted: true });
    expect(await flags()).toEqual({ wanted: true, opens: 'direct' });
    await setFlags({ wanted: false });
    expect(await flags()).toEqual({ wanted: false, opens: 'direct' });
  });
});

describe('forget', () => {
  it('empties both stores', async () => {
    await keep(note('a'));
    await setFlags({ wanted: true, opens: 'safari' });
    await forget();
    expect(await allStored()).toEqual([]);
    expect(await flags()).toEqual({ wanted: undefined, opens: 'safari' });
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

describe('a failure', () => {
  afterEach(() => vi.restoreAllMocks());

  it('rejects with an Error when the transaction is aborted without one', async () => {
    const get = IDBObjectStore.prototype.get;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      const request = get.call(this, key);
      this.transaction.abort();
      return request;
    });
    await expect(stored('a')).rejects.toBeInstanceOf(Error);
  });

  it('rejects with an Error when the database can’t be opened', async () => {
    await new Promise<void>((resolve) => {
      const request = indexedDB.open('nearhost-notifications', 2);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    await expect(keep(note('a'))).rejects.toBeInstanceOf(Error);
  });
});
