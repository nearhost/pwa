import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  alwaysBrowser,
  dismissOpened,
  dismissedAt,
  pruneDismissals,
  documentsTheme,
  notificationsOffered,
  openProjectsIn,
  setAlwaysBrowser,
  setOpenProjectsIn,
  setDocumentsTheme,
  setNotificationsOffered,
} from './settings.js';
import { dismissals } from './dismissals.svelte.js';

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('device settings', () => {
  it('opens projects in the app unless the device says the browser', () => {
    expect(openProjectsIn()).toBe('app');
    store.set('nearhost.openProjectsIn', 'browser');
    expect(openProjectsIn()).toBe('browser');
    store.set('nearhost.openProjectsIn', 'nonsense');
    expect(openProjectsIn()).toBe('app');
  });

  it('keeps "always open in the browser" per project, as 1 when set', () => {
    expect(alwaysBrowser('shop')).toBe(false);
    setAlwaysBrowser('shop', true);
    expect(store.get('nearhost.alwaysBrowser.shop')).toBe('1');
    expect(alwaysBrowser('shop')).toBe(true);
    expect(alwaysBrowser('blog')).toBe(false);
    setAlwaysBrowser('shop', false);
    expect(store.has('nearhost.alwaysBrowser.shop')).toBe(false);
  });

  it('reads as the defaults when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(openProjectsIn()).toBe('app');
    expect(alwaysBrowser('shop')).toBe(false);
    expect(() => setAlwaysBrowser('shop', true)).not.toThrow();
    // Kept for the session instead.
    expect(alwaysBrowser('shop')).toBe(true);
    setAlwaysBrowser('shop', false);
    expect(alwaysBrowser('shop')).toBe(false);
  });
});

describe('the documents theme', () => {
  it('is paper unless the device says app or written', () => {
    expect(documentsTheme()).toBe('paper');
    store.set('nearhost.documentsTheme', 'app');
    expect(documentsTheme()).toBe('app');
    store.set('nearhost.documentsTheme', 'written');
    expect(documentsTheme()).toBe('written');
    store.set('nearhost.documentsTheme', 'nonsense');
    expect(documentsTheme()).toBe('paper');
  });

  it('is kept under nearhost.documentsTheme', () => {
    setDocumentsTheme('app');
    expect(store.get('nearhost.documentsTheme')).toBe('app');
    expect(documentsTheme()).toBe('app');
    setDocumentsTheme('paper');
    expect(store.get('nearhost.documentsTheme')).toBe('paper');
  });

  it('lasts the session when storage throws', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(documentsTheme()).toBe('paper');
    expect(() => setDocumentsTheme('written')).not.toThrow();
    expect(documentsTheme()).toBe('written');
    setDocumentsTheme('paper');
    expect(documentsTheme()).toBe('paper');
  });
});

describe('where projects open', () => {
  it('is kept under nearhost.openProjectsIn', () => {
    setOpenProjectsIn('browser');
    expect(store.get('nearhost.openProjectsIn')).toBe('browser');
    expect(openProjectsIn()).toBe('browser');
    setOpenProjectsIn('app');
    expect(store.get('nearhost.openProjectsIn')).toBe('app');
    expect(openProjectsIn()).toBe('app');
  });

  it('lasts the session when storage throws, and storage wins again once it works', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(() => setOpenProjectsIn('browser')).not.toThrow();
    expect(openProjectsIn()).toBe('browser');
    vi.unstubAllGlobals();
    store = new Map([['nearhost.openProjectsIn', 'app']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    setOpenProjectsIn('app');
    expect(openProjectsIn()).toBe('app');
  });
});

describe('dismissed opened documents', () => {
  it('is kept per tree under nearhost.dismissedOpened.<tree>', () => {
    expect(dismissedAt('T1')).toBeUndefined();
    dismissOpened('T1', '2026-11-27T10:00:00Z');
    expect(store.get('nearhost.dismissedOpened.T1')).toBe('2026-11-27T10:00:00Z');
    expect(dismissedAt('T1')).toBe('2026-11-27T10:00:00Z');
    expect(dismissedAt('T2')).toBeUndefined();
  });

  it('bumps the signal the views read', () => {
    const before = dismissals.version;
    dismissOpened('T3', '2026-11-27T10:00:00Z');
    expect(dismissals.version).toBe(before + 1);
  });

  it('lasts the session when storage throws', () => {
    const boom = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom });
    expect(dismissedAt('T9')).toBeUndefined();
    expect(() => dismissOpened('T9', '2026-11-27T10:00:00Z')).not.toThrow();
    expect(dismissedAt('T9')).toBe('2026-11-27T10:00:00Z');
  });
});

describe('pruning dismissals', () => {
  it('removes dismissals whose key is not in the set, and nothing else', () => {
    dismissOpened('keep', '2026-11-27T10:00:00Z');
    dismissOpened('gone', '2026-11-27T10:00:00Z');
    store.set('nearhost.openProjectsIn', 'browser');
    store.set('other', 'x');
    pruneDismissals(new Set(['keep']));
    expect(store.has('nearhost.dismissedOpened.keep')).toBe(true);
    expect(store.has('nearhost.dismissedOpened.gone')).toBe(false);
    expect(store.get('nearhost.openProjectsIn')).toBe('browser');
    expect(store.get('other')).toBe('x');
    expect(dismissedAt('gone')).toBeUndefined();
    expect(dismissedAt('keep')).toBe('2026-11-27T10:00:00Z');
  });
});

describe("the overview's offer of notifications", () => {
  it('is kept under nearhost.notificationsOffered, and signals the views', () => {
    const before = dismissals.version;
    expect(notificationsOffered()).toBe(false);
    setNotificationsOffered();
    expect(store.get('nearhost.notificationsOffered')).toBe('1');
    expect(notificationsOffered()).toBe(true);
    expect(dismissals.version).toBe(before + 1);
  });

  it('lasts the session when storage throws', () => {
    const boom = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom });
    expect(notificationsOffered()).toBe(false);
    expect(() => setNotificationsOffered()).not.toThrow();
    expect(notificationsOffered()).toBe(true);
  });
});
