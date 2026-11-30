// Sending a save once. If the answer is lost (the connection drops after the core got the
// request), the save may have happened: ask the core before saying anything, and never send it
// again, which would add the project or server twice.
import type { Client } from '#lib/api/client.js';
import { ApiError } from '#lib/api/client.js';
import type { State } from '#lib/api/types.js';
import { apiClient, appState } from '#lib/state.svelte.js';

/** Resolves true once check() is true, or false when ms pass first. Checks every 100 ms. */
export function until(check: () => boolean, ms: number): Promise<boolean> {
  if (check()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (check()) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - started >= ms) {
        clearInterval(timer);
        resolve(false);
      }
    }, 100);
  });
}

/** Waits up to 30 seconds for the connection to the core to be live again. */
export const untilLive = (): Promise<boolean> =>
  until(() => appState.connection === 'live', 30_000);

/**
 * Calls send once. Its answer comes back as `saved`. When it fails without an answer from the core
 * (a network error), the state is read, and `landed` says whether the save is in it: then the save
 * counts as made (`saved: 'landed'`); otherwise the original error is thrown. When the state can't
 * be read either, it is read once more after `live` says the connection is back (false: it didn't
 * come back in time, and the original error is thrown). An answer that is a refusal (an ApiError)
 * is thrown as it is.
 */
export async function saveOnce<T>(
  send: () => Promise<T>,
  landed: (state: State) => boolean,
  client: Pick<Client, 'get'> = apiClient(),
  live: () => Promise<boolean> = untilLive,
): Promise<{ saved: T | 'landed' }> {
  try {
    return { saved: await send() };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    let state: State;
    try {
      state = await client.get('/v1/state');
    } catch {
      if (!(await live())) throw error;
      try {
        state = await client.get('/v1/state');
      } catch {
        throw error;
      }
    }
    if (landed(state)) return { saved: 'landed' };
    throw error;
  }
}

/** Whether error is a network failure: no answer came back, so the save may have happened. */
export const isLost = (error: unknown) => !(error instanceof ApiError);

/**
 * Whether a refusal after a lost save is the save itself found in place: the core says the name is
 * taken (409) or the old one is gone (404), and the state shows the save there.
 */
export function landedAfterLoss(
  error: unknown,
  lost: boolean,
  landed: (state: State) => boolean,
): boolean {
  if (!lost || !(error instanceof ApiError) || !appState.state) return false;
  const taken = error.status === 409 && error.problem.code === 'setup.name-taken';
  return (taken || error.status === 404) && landed(appState.state);
}
