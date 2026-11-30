import { describe, expect, it, vi } from 'vitest';
import { ApiError, createClient } from '#lib/api/client.js';
import { fakeFetch, json, session, state } from '#lib/api/testing.js';
import type { State } from '#lib/api/types.js';
import { appState } from '#lib/state.svelte.js';
import { Unconfirmed, landedAfterLoss, saveOnce, until, untilLive } from './save.js';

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

  it('is unconfirmed when the state cannot be read and the connection stays down', async () => {
    const { fake, client } = core(new TypeError('still down'));
    const lost = new TypeError('Failed to fetch');
    const live = vi.fn(() => Promise.resolve(false));
    const thrown = await saveOnce(
      () => Promise.reject(lost),
      () => true,
      client,
      live,
    ).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Unconfirmed);
    expect((thrown as Unconfirmed).cause).toBe(lost);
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

  it('is unconfirmed when the read after the connection is back fails too', async () => {
    const { fake, client } = core(new TypeError('still down'));
    const lost = new TypeError('Failed to fetch');
    await expect(
      saveOnce(
        () => Promise.reject(lost),
        () => true,
        client,
        () => Promise.resolve(true),
      ),
    ).rejects.toBeInstanceOf(Unconfirmed);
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

  it('resolves false at once when its signal is aborted, and checks no more', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const check = vi.fn(() => false);
      const waiting = until(check, 30_000, controller.signal);
      await vi.advanceTimersByTimeAsync(250);
      controller.abort();
      expect(await waiting).toBe(false);
      const checks = check.mock.calls.length;
      await vi.advanceTimersByTimeAsync(1000);
      expect(check.mock.calls.length).toBe(checks);
      expect(vi.getTimerCount()).toBe(0);
      expect(await until(() => true, 1000, controller.signal)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('untilLive', () => {
  it('waits for the connection, and gives up when called off', async () => {
    appState.connection = 'lost';
    const controller = new AbortController();
    const waiting = untilLive(controller.signal);
    controller.abort();
    expect(await waiting).toBe(false);
    appState.connection = 'live';
    expect(await untilLive()).toBe(true);
    appState.connection = 'connecting';
  });
});

describe('landedAfterLoss', () => {
  const taken = new ApiError(409, { error: 'x', title: 'Taken', code: 'setup.name-taken' });
  const other = new ApiError(409, { error: 'x', title: 'Clash', code: 'setup.host-clash' });
  const gone = new ApiError(404, { error: 'x', title: 'Gone', code: 'control.not-found' });

  it('takes a name-taken or not-found refusal after a lost save as the save, when the state has it', async () => {
    appState.state = state(4);
    expect(await landedAfterLoss(taken, true, () => true)).toBe(true);
    expect(await landedAfterLoss(gone, true, () => true)).toBe(true);
    expect(await landedAfterLoss(taken, false, () => true)).toBe(false);
    expect(await landedAfterLoss(other, true, () => true)).toBe(false);
    expect(await landedAfterLoss(new TypeError('x'), true, () => true)).toBe(false);
  });

  it('waits up to 3 seconds for the state to catch up, unless called off', async () => {
    vi.useFakeTimers();
    try {
      appState.state = undefined;
      const caught = landedAfterLoss(taken, true, () => true);
      await vi.advanceTimersByTimeAsync(1000);
      appState.state = state(5);
      await vi.advanceTimersByTimeAsync(100);
      expect(await caught).toBe(true);
      const never = landedAfterLoss(taken, true, () => false);
      await vi.advanceTimersByTimeAsync(3100);
      expect(await never).toBe(false);
      const controller = new AbortController();
      const off = landedAfterLoss(taken, true, () => false, controller.signal);
      controller.abort();
      expect(await off).toBe(false);
    } finally {
      vi.useRealTimers();
      appState.state = undefined;
    }
  });
});
