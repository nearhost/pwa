import { describe, expect, it, vi } from 'vitest';
import { ApiError, createClient } from '#lib/api/client.js';
import { fakeFetch, json, session, state } from '#lib/api/testing.js';
import type { State } from '#lib/api/types.js';
import { appState } from '#lib/state.svelte.js';
import { landedAfterLoss, saveOnce, until } from './save.js';

function core(landed: State | Error) {
  const fake = fakeFetch();
  fake.on('GET /api/v1/session', () => json(session()));
  fake.on('GET /api/v1/state', () => {
    if (landed instanceof Error) throw landed;
    return json(landed);
  });
  return { fake, client: createClient({ fetch: fake.fetch }) };
}

describe('saveOnce', () => {
  it('returns the answer without reading the state', async () => {
    const { fake, client } = core(state(1));
    const send = vi.fn(() => Promise.resolve({ name: 'shop' }));
    expect(await saveOnce(send, () => true, client)).toEqual({ saved: { name: 'shop' } });
    expect(fake.count('GET /api/v1/state')).toBe(0);
  });

  it('rethrows an answer from the core without reading the state', async () => {
    const { fake, client } = core(state(1));
    const refused = new ApiError(409, { error: 'x', title: 'Taken' });
    const send = vi.fn(() => Promise.reject(refused));
    await expect(saveOnce(send, () => true, client)).rejects.toBe(refused);
    expect(send).toHaveBeenCalledTimes(1);
    expect(fake.count('GET /api/v1/state')).toBe(0);
  });

  it('says landed when the save is in the state after a network failure', async () => {
    const { client } = core(state(2));
    const send = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await saveOnce(send, (s) => s.seq === 2, client)).toEqual({ saved: 'landed' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rethrows the original error when the save is not in the state', async () => {
    const { client } = core(state(2));
    const lost = new TypeError('Failed to fetch');
    await expect(
      saveOnce(
        () => Promise.reject(lost),
        () => false,
        client,
      ),
    ).rejects.toBe(lost);
  });

  it('rethrows the original error when the state cannot be read and the connection stays down', async () => {
    const { fake, client } = core(new TypeError('still down'));
    const lost = new TypeError('Failed to fetch');
    const live = vi.fn(() => Promise.resolve(false));
    await expect(
      saveOnce(
        () => Promise.reject(lost),
        () => true,
        client,
        live,
      ),
    ).rejects.toBe(lost);
    expect(live).toHaveBeenCalledTimes(1);
    expect(fake.count('GET /api/v1/state')).toBe(1);
  });

  it('reads the state once more when the connection is back, and says landed', async () => {
    const fake = fakeFetch();
    let reads = 0;
    fake.on('GET /api/v1/state', () => {
      if (reads++ === 0) throw new TypeError('still down');
      return json(state(3));
    });
    const client = createClient({ fetch: fake.fetch });
    const send = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const live = vi.fn(() => Promise.resolve(true));
    expect(await saveOnce(send, (s) => s.seq === 3, client, live)).toEqual({ saved: 'landed' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(fake.count('GET /api/v1/state')).toBe(2);
  });

  it('rethrows the original error when the read after the connection is back fails too', async () => {
    const { fake, client } = core(new TypeError('still down'));
    const lost = new TypeError('Failed to fetch');
    await expect(
      saveOnce(
        () => Promise.reject(lost),
        () => true,
        client,
        () => Promise.resolve(true),
      ),
    ).rejects.toBe(lost);
    expect(fake.count('GET /api/v1/state')).toBe(2);
  });
});

describe('until', () => {
  it('resolves true once the check is true, or false when the time is up', async () => {
    vi.useFakeTimers();
    try {
      let ready = false;
      const yes = until(() => ready, 1000);
      await vi.advanceTimersByTimeAsync(300);
      ready = true;
      await vi.advanceTimersByTimeAsync(100);
      expect(await yes).toBe(true);
      const no = until(() => false, 1000);
      await vi.advanceTimersByTimeAsync(1100);
      expect(await no).toBe(false);
      expect(await until(() => true, 0)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('landedAfterLoss', () => {
  const taken = new ApiError(409, { error: 'x', title: 'Taken', code: 'setup.name-taken' });
  const other = new ApiError(409, { error: 'x', title: 'Clash', code: 'setup.host-clash' });
  const gone = new ApiError(404, { error: 'x', title: 'Gone', code: 'control.not-found' });

  it('takes a name-taken or not-found refusal after a lost save as the save, when the state has it', () => {
    appState.state = state(4);
    expect(landedAfterLoss(taken, true, () => true)).toBe(true);
    expect(landedAfterLoss(gone, true, () => true)).toBe(true);
    expect(landedAfterLoss(taken, false, () => true)).toBe(false);
    expect(landedAfterLoss(taken, true, () => false)).toBe(false);
    expect(landedAfterLoss(other, true, () => true)).toBe(false);
    expect(landedAfterLoss(new TypeError('x'), true, () => true)).toBe(false);
    appState.state = undefined;
    expect(landedAfterLoss(taken, true, () => true)).toBe(false);
  });
});
