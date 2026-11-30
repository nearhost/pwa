// Sending a save once. If the answer is lost (the connection drops after the core got the
// request), the save may have happened: ask the core before saying anything, and never send it
// again, which would add the project or server twice.
import type { Client } from '#lib/api/client.js';
import { ApiError } from '#lib/api/client.js';
import type { State } from '#lib/api/types.js';
import { apiClient } from '#lib/state.svelte.js';

/**
 * Calls send once. Its answer comes back as `saved`. When it fails without an answer from the core
 * (a network error), the state is read, and `landed` says whether the save is in it: then the save
 * counts as made (`saved: 'landed'`); otherwise the original error is thrown. An answer that is a
 * refusal (an ApiError) is thrown as it is.
 */
export async function saveOnce<T>(
  send: () => Promise<T>,
  landed: (state: State) => boolean,
  client: Pick<Client, 'get'> = apiClient(),
): Promise<{ saved: T | 'landed' }> {
  try {
    return { saved: await send() };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    let state: State;
    try {
      state = await client.get('/v1/state');
    } catch {
      throw error;
    }
    if (landed(state)) return { saved: 'landed' };
    throw error;
  }
}
