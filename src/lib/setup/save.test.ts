import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import { fakeFetch, json, session, state } from '#lib/api/testing.js';
import { createClient } from '#lib/api/client.js';
import type { State } from '#lib/api/types.js';
import { saveOnce } from './save.js';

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

  it('rethrows the original error when the state cannot be read either', async () => {
    const { client } = core(new TypeError('still down'));
    const lost = new TypeError('Failed to fetch');
    await expect(
      saveOnce(
        () => Promise.reject(lost),
        () => true,
        client,
      ),
    ).rejects.toBe(lost);
  });
});
