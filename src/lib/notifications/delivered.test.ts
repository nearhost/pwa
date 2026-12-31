import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeDelivered, showBadge } from './delivered.js';

afterEach(() => vi.unstubAllGlobals());

describe('the app’s badge', () => {
  it('is the count, and is cleared at none', async () => {
    const nav = {
      setAppBadge: vi.fn(() => Promise.resolve()),
      clearAppBadge: vi.fn(() => Promise.resolve()),
    };
    vi.stubGlobal('navigator', nav);
    await showBadge(3);
    expect(nav.setAppBadge).toHaveBeenCalledExactlyOnceWith(3);
    expect(nav.clearAppBadge).not.toHaveBeenCalled();
    await showBadge(0);
    expect(nav.clearAppBadge).toHaveBeenCalledOnce();
  });

  it('is left alone where there is none, or it is refused', async () => {
    vi.stubGlobal('navigator', {});
    await expect(showBadge(3)).resolves.toBeUndefined();
    await expect(showBadge(0)).resolves.toBeUndefined();
    vi.stubGlobal('navigator', { setAppBadge: () => Promise.reject(new Error('no')) });
    await expect(showBadge(3)).resolves.toBeUndefined();
  });
});

describe('delivered notifications', () => {
  it('that are over are closed, and the others stay', async () => {
    const all = [{ id: 'a', approval: 'r1' }, { id: 'b' }, undefined].map((data) => ({
      data,
      close: vi.fn(),
    }));
    const registration = { getNotifications: () => Promise.resolve(all) };
    vi.stubGlobal('navigator', {
      serviceWorker: { getRegistration: () => Promise.resolve(registration) },
    });
    await closeDelivered(({ approval }) => approval === 'r1');
    expect(all.map((n) => n.close.mock.calls.length)).toEqual([1, 0, 0]);
  });

  it.each([
    ['no worker', {}],
    ['no registration', { serviceWorker: { getRegistration: () => Promise.resolve(undefined) } }],
    ['a refusal', { serviceWorker: { getRegistration: () => Promise.reject(new Error('no')) } }],
  ])('do no harm with %s', async (_, nav) => {
    vi.stubGlobal('navigator', nav);
    await expect(closeDelivered(() => true)).resolves.toBeUndefined();
  });
});
