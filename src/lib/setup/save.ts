// Sending a save once. If the answer is lost (the connection drops after the core got the
// request), the save may have happened: ask the core before saying anything, and never send it
// again, which would add the project or server twice.
import type { Client } from '#lib/api/client.js';
import { ApiError } from '#lib/api/client.js';
import type { State } from '#lib/api/types.js';
import { apiClient, appState } from '#lib/state.svelte.js';

/**
 * Resolves true once check() is true, or false when ms pass first or signal is aborted. Checks
 * every 100 ms.
 */
export function until(check: () => boolean, ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (check()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const started = Date.now();
    const done = (answer: boolean) => {
      clearInterval(timer);
      signal?.removeEventListener('abort', aborted);
      resolve(answer);
    };
    const aborted = () => done(false);
    const timer = setInterval(() => {
      if (check()) done(true);
      else if (Date.now() - started >= ms) done(false);
    }, 100);
    signal?.addEventListener('abort', aborted, { once: true });
  });
}

/** Waits up to 30 seconds for the connection to the core to be live again (false: it wasn't). */
export const untilLive = (signal?: AbortSignal): Promise<boolean> =>
  until(() => appState.connection === 'live', 30_000, signal);

/**
 * A save whose answer was lost and whose state could not be read either: it may have happened.
 * `cause` is the error the save failed with.
 */
export class Unconfirmed extends Error {
  constructor(cause: unknown) {
    super('No answer came back, and the state could not be read', { cause });
    this.name = 'Unconfirmed';
  }
}

/**
 * Calls send once. Its answer comes back as `saved`. When it fails without an answer from the core
 * (a network error), the state is read, and `landed` says whether the save is in it: then the save
 * counts as made (`saved: 'landed'`); otherwise the original error is thrown. When the state can't
 * be read either, it is read once more after `live` says the connection is back; when it didn't
 * come back (or the wait was called off) or that read fails too, an Unconfirmed is thrown. An
 * answer that is a refusal (an ApiError) is thrown as it is.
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
      if (!(await live())) throw new Unconfirmed(error);
      try {
        state = await client.get('/v1/state');
      } catch {
        throw new Unconfirmed(error);
      }
    }
    if (landed(state)) return { saved: 'landed' };
    throw error;
  }
}

/**
 * Whether a refusal after an unconfirmed save is the save itself found in place: the core says the
 * name is taken (409) or the old one is gone (404), and the state shows the save there, waiting up
 * to 3 seconds (or until signal is aborted) for the state to catch up after the connection is back.
 */
export async function landedAfterLoss(
  error: unknown,
  lost: boolean,
  landed: (state: State) => boolean,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!lost || !(error instanceof ApiError)) return false;
  const taken = error.status === 409 && error.problem.code === 'setup.name-taken';
  if (!taken && error.status !== 404) return false;
  return until(() => !!appState.state && landed(appState.state), 3000, signal);
}
