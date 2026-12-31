// The notifications the core keeps, as the app follows them: fetched each time the event stream
// attaches or is reset, and kept up with its envelopes in between, by the rules in model.ts. The
// root layout starts it on mount.
import { ApiError } from '#lib/api/client.js';
import { readTimeout } from '#lib/api/events.js';
import type { Envelope, NotificationRecord } from '#lib/api/types.js';
import { apiClient, appState, followEnvelopes, followStream } from '#lib/state.svelte.js';
import { applied, emptyHistory, fetched, markedRead, withStored, type Shown } from './model.js';
import type { PushPayload } from './payload.js';

/**
 * - `waiting`: the core hasn't answered with them yet.
 * - `loaded`: the list is the core's, as of the last time the stream was attached.
 * - `unsupported`: the core is too old to have any.
 */
export type ListStatus = 'waiting' | 'loaded' | 'unsupported';

let history = $state.raw(emptyHistory);
let status = $state<ListStatus>('waiting');
let loading = $state(false);
let error = $state('');

export const notifications = {
  /** The core's, newest first; before `loaded`, only those that came on the stream. */
  get items(): NotificationRecord[] {
    return history.items;
  },
  /**
   * How many are unread, for the sections' badges: the state's count until the list is loaded,
   * then the list's own, so that the badge and the dots never disagree.
   */
  get unread(): number {
    if (status === 'unsupported') return 0;
    if (status === 'waiting') return appState.state?.unread ?? 0;
    return history.items.filter((n) => !n.read).length;
  },
  get status(): ListStatus {
    return status;
  },
  /** Whether the core is being asked for them now. */
  get loading(): boolean {
    return loading;
  },
  /** Why the core's last answer wasn't the list; '' when it was, or when it gave none. */
  get error(): string {
    return error;
  },
};

/** The list with what this device kept of the pushes it lacks. */
export function listWith(stored: PushPayload[]): Shown[] {
  return withStored(history, stored);
}

// Each fetch's number: the answer to an older one is dropped, and whoever waits for it waits for
// the newest instead.
let fetches = 0;
let newest: Promise<void> | undefined;
// The envelopes that came since the newest fetch began, while it waits.
let since: Envelope[] | undefined;
// What was read here and the core hasn't been told.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing renders it
const untold = new Set<string>();

/** Follows the core's notifications until the returned function is called. */
export function startNotifications(): () => void {
  const ends = [
    // Before followStream, which may begin a fetch at once. Those the state already has count too:
    // after a reset that is how the ones it held up are given out.
    followEnvelopes((envelope) => {
      since?.push(envelope);
      history = applied(history, envelope);
    }),
    followStream(() => {
      if (untold.size > 0) void tell({ ids: [...untold] }, [...untold]);
      void load();
    }),
  ];
  return () => ends.forEach((end) => end());
}

/** Fetches the history. Resolves once it, or a later fetch that superseded it, has ended. */
export function load(): Promise<void> {
  loading = true;
  since = [];
  newest = fetchNow(++fetches);
  return newest;
}

async function fetchNow(mine: number): Promise<void> {
  try {
    const answer = await apiClient().get('/v1/notifications', {
      signal: AbortSignal.timeout(readTimeout),
    });
    if (mine !== fetches) return newest;
    history = fetched(history, answer.notifications, since ?? []);
    status = 'loaded';
    error = '';
  } catch (e) {
    if (mine !== fetches) return newest;
    const answered = e instanceof ApiError ? e.status : 0;
    if (answered === 404 || answered === 501) {
      status = 'unsupported';
      error = '';
    } else {
      // No answer at all is the connection's to say, unless it says it is live.
      error = answered ? (e as ApiError).message : 'it gave no answer';
    }
  }
  since = undefined;
  loading = false;
}

/** Marks these as read, or all of them. If the core can't be told now, it is once it is back. */
export async function markRead(ids?: string[]): Promise<void> {
  const unread = ids
    ? ids.filter((id) => !history.read.has(id))
    : history.items.filter((n) => !n.read).map((n) => n.id);
  if (unread.length === 0) return;
  history = markedRead(history, unread);
  await tell(ids ? { ids: unread } : { all: true }, unread);
}

async function tell(body: { ids: string[] } | { all: true }, ids: string[]): Promise<void> {
  // By ID, so that telling the core later marks nothing that came in between.
  for (const id of ids) untold.add(id);
  try {
    await apiClient().send('POST', '/v1/notifications/read', body);
  } catch (e) {
    // One the core refuses is no use to repeat.
    if (!(e instanceof ApiError) || e.status >= 500) return;
  }
  for (const id of ids) untold.delete(id);
}

/** Forgets them all, as the device is signed out. */
export function forgetNotifications() {
  fetches++;
  newest = undefined;
  since = undefined;
  untold.clear();
  history = emptyHistory;
  status = 'waiting';
  loading = false;
  error = '';
}
