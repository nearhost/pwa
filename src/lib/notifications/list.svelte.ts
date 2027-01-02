// The notifications the core keeps, as the app follows them: fetched each time the event stream
// attaches or is reset, and after a config change; and kept up with its envelopes in between, by the
// rules in model.ts. The root layout starts it on mount.
import { ApiError } from '#lib/api/client.js';
import { readTimeout } from '#lib/api/events.js';
import type { Envelope, NotificationRecord } from '#lib/api/types.js';
import { rereads } from '#lib/reread.js';
import {
  apiClient,
  appState,
  followEnvelopes,
  followStream,
  type EnvelopeInfo,
} from '#lib/state.svelte.js';
import {
  applied,
  emptyHistory,
  fetched,
  isAnothers,
  isRead,
  markedRead,
  withStored,
  type Ref,
  type Shown,
} from './model.js';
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
   * How many are unread, for the sections' badges: until the list is loaded the state's count,
   * less those known to be read since, then the list's own, so that the badge and the dots never
   * disagree. The first is approximate: the state doesn't say which it counted, so one it no
   * longer did may be taken off again, until the list comes.
   */
  get unread(): number {
    if (status === 'unsupported') return 0;
    if (status === 'waiting') return Math.max(0, (appState.state?.unread ?? 0) - history.read.size);
    return history.items.filter((n) => !n.read).length;
  },
  /** The IDs of those known to be read, listed or not: another set only when one joins it. */
  get read(): ReadonlySet<string> {
    return history.read;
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

/** Whether n, such as one that was pushed, is known to be read. */
export const isKnownRead = (n: Ref): boolean => isRead(history, n);

/**
 * Marks as read the one that is open, unless the list has its ID for another. Without waiting for
 * the list, which alone tells that: the app may be about to leave for Safari, which suspends it.
 */
export function markOpen(n: Ref) {
  if (!isAnothers(history, n)) void markRead([n.id]);
}

/** The list with what this device kept of the pushes it lacks. */
export function listWith(stored: PushPayload[]): Shown[] {
  return withStored(history, stored);
}

// Each fetch's number: the answer to an older one is dropped, and whoever waits for it waits for
// the newest instead.
let fetches = 0;
let newest: Promise<boolean> | undefined;
// The envelopes that came since the newest fetch began, while it waits.
let since: Envelope[] | undefined;
// Who waits for the core to answer.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing renders it
const waiting = new Set<() => void>();
// What was read here and the core hasn't been told.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing renders it
const untold = new Set<string>();
// Every ID that has come, on the stream or in an answer: an envelope with one of them is no news.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing renders it
const seen = new Set<string>();

/**
 * Follows the core's notifications until the returned function is called. onNew is told of each one
 * that comes on the stream for the first time and is listed, once the list has it: not of updates,
 * nor of those that a fetch brought.
 */
export function startNotifications(
  onNew?: (n: NotificationRecord, info: EnvelopeInfo) => void,
): () => void {
  const again = rereads(reload, () => appState.connection === 'live');
  const ends = [
    again.stop,
    // No envelope tells of the other machine's, which come and go with a link. The config does,
    // though not that it is about that.
    followEnvelopes(({ kind }) => {
      if (kind === 'config') again.ask();
    }),
    // Before followStream, which may begin a fetch at once. Those the state already has count too:
    // after a reset that is how the ones it held up are given out.
    followEnvelopes((envelope, info) => {
      since?.push(envelope);
      history = applied(history, envelope);
      const id = envelope.notification?.id;
      if (!id || seen.has(id)) return;
      seen.add(id);
      const listed = history.items.find((n) => n.id === id);
      if (listed) onNew?.(listed, info);
    }),
    followStream(() => {
      if (untold.size > 0) void tell([...untold]);
      void load();
    }),
  ];
  return () => ends.forEach((end) => end());
}

/** Fetches the history. Resolves once it, or a later fetch that superseded it, has ended. */
export async function load(): Promise<void> {
  loading = true;
  await begin(false);
}

/** Fetches it behind the list that is there, if one is. Gives whether the core answered. */
function reload(): Promise<boolean> {
  const quiet = status === 'loaded' && !loading;
  if (!quiet) loading = true;
  return begin(quiet);
}

/** A quiet fetch says nothing of itself, nor that it failed: whoever asked for it tries again. */
function begin(quiet: boolean): Promise<boolean> {
  since = [];
  newest = fetchNow(++fetches, quiet);
  return newest;
}

/**
 * Resolves once the core has answered with them, or that it has none: to the next fetch or, if
 * that fails, to a later one, such as the stream makes as it attaches. Or once signal ends it.
 */
export function untilAnswered(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      waiting.delete(done);
      resolve();
    };
    waiting.add(done);
    signal.addEventListener('abort', done, { once: true });
  });
}

async function fetchNow(mine: number, quiet: boolean): Promise<boolean> {
  let failure = '';
  try {
    const answer = await apiClient().get('/v1/notifications', {
      signal: AbortSignal.timeout(readTimeout),
    });
    if (mine !== fetches) return newest ?? true;
    history = fetched(history, answer.notifications, since ?? []);
    for (const n of answer.notifications) seen.add(n.id);
    status = 'loaded';
  } catch (e) {
    if (mine !== fetches) return newest ?? true;
    const answered = e instanceof ApiError ? e.status : 0;
    if (answered === 404 || answered === 501) status = 'unsupported';
    // No answer at all is the connection's to say, unless it says it is live.
    else failure = answered ? (e as ApiError).message : 'it gave no answer';
  }
  since = undefined;
  loading = false;
  if (!failure || !quiet) error = failure;
  if (!failure) for (const done of waiting) done();
  return !failure;
}

/**
 * Marks these as read, or all that are listed: not every one the core has, which could be one the
 * person hasn't been shown. If the core can't be told now, it is once it is back.
 */
export async function markRead(ids?: string[]): Promise<void> {
  const unread = ids
    ? ids.filter((id) => !history.read.has(id))
    : history.items.filter((n) => !n.read).map((n) => n.id);
  if (unread.length === 0) return;
  history = markedRead(history, unread);
  await tell(unread);
}

async function tell(ids: string[]): Promise<void> {
  for (const id of ids) untold.add(id);
  try {
    // It outlives the page: one is marked just as the app leaves for Safari.
    await apiClient().send('POST', '/v1/notifications/read', { ids }, { keepalive: true });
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
  seen.clear();
  history = emptyHistory;
  status = 'waiting';
  loading = false;
  error = '';
}
