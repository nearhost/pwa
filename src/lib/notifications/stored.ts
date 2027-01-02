// The notifications this device keeps, so they can be read while the core can't be reached, and
// its choices about them. In IndexedDB, which the service worker and the page share: each call
// opens its own connection and closes it, so neither holds the other up, and resolves once its
// transaction is complete.
import type { PushPayload } from './payload.js';

export type Flags = {
  /** Undefined when this device has none kept: never asked, signed out, or its storage was lost. */
  wanted?: boolean;
  opens: 'safari' | 'direct';
};

const database = 'nearhost-notifications';
const kept = 100;

type Store = 'items' | 'flags';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('items', { keyPath: 'id' });
      request.result.createObjectStore('flags');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

/** Runs body in one transaction; what it returns reads the result once that is complete. */
async function transaction<T>(
  stores: Store[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => () => T,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = body(tx);
      tx.oncomplete = () => resolve(result());
      // An abort that no request's failure caused has no error of its own.
      tx.onabort = () => reject(tx.error ?? new Error('the transaction was aborted'));
    });
  } finally {
    db.close();
  }
}

// An item's key is its id. Two linked cores may use one ID, so one whose core is known is kept
// under both, with its own ID beside them. Not as another version of the database: an older version
// of the app, whose worker or page may still be open, couldn't open that. One it kept has its ID
// alone. A page of such a version takes the key for the ID: while the core is away it lists one the
// core had listed twice, and it marks the key as read, which the core knows nothing of. That ends
// as the page is loaded again.
type Item = PushPayload & { own?: string };

const keyOf = (id: string, core: string) => (core ? JSON.stringify([core, id]) : id);

const toItem = (n: PushPayload): Item =>
  n.core ? { ...n, id: keyOf(n.id, n.core), own: n.id } : n;

const fromItem = ({ own, ...n }: Item): PushPayload => (own === undefined ? n : { ...n, id: own });

const newestFirst = (a: PushPayload, b: PushPayload) =>
  Date.parse(b.created) - Date.parse(a.created);

/**
 * Keeps n, in place of one with its core and ID, and drops all but the newest 100. Only while
 * notifications are wanted here: a push may still come after signing out, and looking in the same
 * transaction leaves none behind whenever that was.
 */
export function keep(n: PushPayload): Promise<void> {
  return transaction(['items', 'flags'], 'readwrite', (tx) => {
    const wanted = tx.objectStore('flags').get('wanted');
    wanted.onsuccess = () => {
      if (wanted.result !== true) return;
      const items = tx.objectStore('items');
      items.put(toItem(n));
      const all: IDBRequest<Item[]> = items.getAll();
      all.onsuccess = () => {
        for (const old of all.result.sort(newestFirst).slice(kept)) items.delete(old.id);
      };
    };
    return () => undefined;
  });
}

/** The one with id that core made; without a core, the one kept under its ID alone. */
export function stored(id: string, core = ''): Promise<PushPayload | undefined> {
  return transaction(['items'], 'readonly', (tx) => {
    const items = tx.objectStore('items');
    const found: IDBRequest<Item | undefined> = items.get(keyOf(id, core));
    const plain: IDBRequest<Item | undefined> = items.get(id);
    return () => {
      if (found.result) return fromItem(found.result);
      const old = plain.result;
      return old && (!old.core || old.core === core) ? fromItem(old) : undefined;
    };
  });
}

/** Every one kept, newest first. */
export function allStored(): Promise<PushPayload[]> {
  return transaction(['items'], 'readonly', (tx) => {
    const request: IDBRequest<Item[]> = tx.objectStore('items').getAll();
    return () => request.result.map(fromItem).sort(newestFirst);
  });
}

export function flags(): Promise<Flags> {
  return transaction(['flags'], 'readonly', (tx) => {
    const store = tx.objectStore('flags');
    const wanted = store.get('wanted');
    const opens = store.get('opens');
    return () => ({
      wanted: typeof wanted.result === 'boolean' ? wanted.result : undefined,
      // The way by Safari works on every device.
      opens: opens.result === 'direct' ? 'direct' : 'safari',
    });
  });
}

/** Sets the flags given; the others stay. */
export function setFlags(f: Partial<Flags>): Promise<void> {
  return transaction(['flags'], 'readwrite', (tx) => {
    for (const [name, value] of Object.entries(f)) tx.objectStore('flags').put(value, name);
    return () => undefined;
  });
}

/** Deletes everything kept, on sign-out. */
export function forget(): Promise<void> {
  return transaction(['items', 'flags'], 'readwrite', (tx) => {
    tx.objectStore('items').clear();
    tx.objectStore('flags').clear();
    return () => undefined;
  });
}
