// The notifications shown over the app while it is open, a few at a time. The core gives the app
// three seconds to say that it showed one, and otherwise pushes it. So one is told of as shown only
// once it is drawn on a page in view; whenever that is in doubt nothing is said, and the push comes.
import type { NotificationRecord, State } from '#lib/api/types.js';
import { apiClient, appState, type EnvelopeInfo } from '#lib/state.svelte.js';
import { markRead, notifications } from './list.svelte.js';
import { isMuted, sameSubject } from './model.js';
import { push, pushSettings } from './push.svelte.js';

/** How many are shown at once: what fits a phone above the sections. */
export const most = 3;
/** How long one that isn't high stays. */
export const stays = 8000;
/** How long the core waits for the app to say that it showed one. */
const coreWaits = 3000;
// One older than this came late, as from a page that was frozen: it has been pushed. Generous, as
// it is the core's clock against this device's.
const stale = 60_000;

export interface Banner {
  /** The place's own, which a newer notification about the same thing takes over. */
  key: number;
  n: NotificationRecord;
}

interface Entry extends Banner {
  /** When it came, by this device's clock. */
  came: number;
  drawn: boolean;
  /** Takes it away when it isn't drawn in time. */
  late?: ReturnType<typeof setTimeout>;
  /** How long it still stays, as of since. */
  left: number;
  since: number;
  timer?: ReturnType<typeof setTimeout>;
}

// The high ones first, then as they came. More than there is room for only when a high one took the
// place of another, which waits here to come back.
let entries = $state.raw<Entry[]>([]);
let room = $state(most);
// Whether they lie clear of what the page may not have covered; none is shown while not.
let clear = true;
let keys = 0;
// Whether the person is at them, so that none goes.
let held = false;

// One that is read, here or elsewhere, or replaced in the list is over.
const current = (e: Entry) => notifications.items.some((n) => n.id === e.n.id && !n.read);
const placed = () => entries.filter(current).slice(0, room);

export const banners = {
  /** Those the page is to show. */
  get items(): Banner[] {
    return placed();
  },
};

/** Drops, until the returned function is called, those not drawn yet when the app is hidden. */
export function startBanners(): () => void {
  const onVisibility = () => {
    // The core pushes these at once.
    if (document.visibilityState === 'hidden') keepOnly((e) => e.drawn);
    time();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    keepOnly(() => false);
    held = false;
    room = most;
    clear = true;
  };
}

/** How many the page has room for, and whether it has a place that is clear for them. */
export function fit(rooms: number, isClear: boolean) {
  room = rooms;
  clear = isClear;
  time();
}

/** Takes one that has just come (see startNotifications). */
export function arrived(n: NotificationRecord, { inState, came }: EnvelopeInfo) {
  keepOnly((e) => current(e) || sameSubject(e.n, n));
  const older = entries.find((e) => sameSubject(e.n, n));
  if (!isWanted(n, inState, came)) {
    if (older) remove(older);
    return;
  }
  const place = placeOf(n, location.pathname, appState.state);
  if (place === 'page') {
    if (older) remove(older);
    whenDrawn(() => void tellShown(n.id, came));
  } else if (place === 'list') {
    // The page may not have its row before the next frame.
    whenDrawn(() => {
      if (!isRowInView(requestLink(n))) return raise(n, came);
      keepOnly((e) => !sameSubject(e.n, n));
      void tellShown(n.id, came);
    });
  } else raise(n, came);
}

function raise(n: NotificationRecord, came: number) {
  if (!notifications.items.some((i) => i.id === n.id && !i.read)) return;
  const older = entries.find((e) => sameSubject(e.n, n));
  // Without a place it isn't shown, so the core pushes it. One that is shown keeps its place, but
  // for a high one, and from that too while the person is at them.
  if (!older && placed().length >= room) {
    if (held || !isHigh(n) || placed().every((e) => isHigh(e.n))) return;
  }
  const entry: Entry = { key: older?.key ?? ++keys, n, came, drawn: false, left: stays, since: 0 };
  entry.late = setTimeout(() => remove(entry), came + coreWaits - Date.now());
  if (older) stop(older);
  const all = older ? entries.with(entries.indexOf(older), entry) : [...entries, entry];
  entries = [...all.filter((e) => isHigh(e.n)), ...all.filter((e) => !isHigh(e.n))];
  time();
}

const isHigh = (n: NotificationRecord) => n.priority === 'high';

function isWanted(n: NotificationRecord, inState: boolean, came: number): boolean {
  if (push.state !== 'on' || document.visibilityState !== 'visible') return false;
  if (n.read || n.priority === 'low') return false;
  if (n.reason === 'muted' || isMuted(pushSettings(), n)) return false;
  // Behind a dialog it would be neither seen nor in reach.
  if (document.querySelector('dialog[open]')) return false;
  // One that waited for a state read is late: past the core's wait it was pushed. After a reset
  // it may have waited at the core too.
  const now = Date.now();
  if (now - came > coreWaits) return false;
  return now - Date.parse(n.created) <= (inState ? coreWaits : stale);
}

/** The address of the request that n is about, if it is about one. */
function requestLink(n: Pick<NotificationRecord, 'approval' | 'event' | 'link'>) {
  if (n.approval) return `/approve/${encodeURIComponent(n.approval)}`;
  // A project's change has no approval.
  return n.event === 'requests' ? n.link : undefined;
}

/**
 * Where the page at path has the request that n is about: it is the request's own page, or the list
 * of all that wait, where its row may be out of view. Only once the state has the request, as before
 * that neither page does.
 */
export function placeOf(
  n: Pick<NotificationRecord, 'approval' | 'event' | 'link'>,
  path: string,
  state: State | undefined,
): 'page' | 'list' | undefined {
  const own = requestLink(n);
  if (!own || (path !== own && path !== '/waiting')) return undefined;
  const waits = n.approval
    ? state?.approvals?.some((a) => a.id === n.approval)
    : // The project says that its change waits.
      Object.entries(state?.projects ?? {}).some(
        ([name, project]) => project.Pending && own === `/change/${encodeURIComponent(name)}`,
      );
  if (!waits) return undefined;
  return path === own ? 'page' : 'list';
}

/** Whether the row that leads to link is whole on the screen, with nothing of the app over it. */
function isRowInView(link: string | undefined): boolean {
  const row = [...document.querySelectorAll('main a')].find((a) => a.getAttribute('href') === link);
  if (!row) return false;
  const { top, bottom, left, right } = row.getBoundingClientRect();
  // Out of the screen there is nothing at a point.
  return [top + 2, bottom - 2].every((y) =>
    [left + 20, (left + right) / 2, right - 20].every((x) =>
      row.contains(document.elementFromPoint(x, y)),
    ),
  );
}

/** The banner of the one with id is on the page: with the next frame it is shown. */
export function drawn(id: string) {
  const entry = placed().find((e) => e.n.id === id);
  if (!entry || !clear) return;
  // Back in its place.
  if (entry.drawn) return time();
  // The page was frozen: it was pushed meanwhile.
  if (Date.now() - entry.came > coreWaits) return remove(entry);
  whenDrawn(() => {
    if (entry.drawn || !clear || !placed().includes(entry)) return;
    entry.drawn = true;
    clearTimeout(entry.late);
    void tellShown(id, entry.came);
    time();
  });
}

/** Calls body once the page as it is now is drawn; a page out of view draws nothing. */
function whenDrawn(body: () => void) {
  requestAnimationFrame(() => {
    if (document.visibilityState === 'visible') body();
  });
}

async function tellShown(id: string, came: number): Promise<void> {
  // Too late: it was pushed.
  if (Date.now() - came > coreWaits) return;
  try {
    await apiClient().send('POST', '/v1/notifications/{id}/shown', undefined, { id });
  } catch {
    // Not told, the core pushes it too: twice is better than never.
  }
}

/** Has the time of all stand still while the person is at them. */
export function hold(on: boolean) {
  held = on;
  time();
}

// Has the time run of those in view, but for the high ones, and stand still of the others: while
// the app is hidden, and of one that gave its place to a high one.
function time() {
  const isStill = held || !clear || document.visibilityState !== 'visible';
  const seen = isStill ? [] : placed();
  for (const e of entries) {
    const runs = e.drawn && !isHigh(e.n) && seen.includes(e);
    if (runs === !!e.timer) continue;
    if (runs) {
      e.since = Date.now();
      e.timer = setTimeout(() => remove(e), e.left);
    } else {
      clearTimeout(e.timer);
      e.timer = undefined;
      e.left -= Date.now() - e.since;
    }
  }
}

/** Closes the banner of the one with id, which stays unread. */
export function dismiss(id: string) {
  keepOnly((e) => e.n.id !== id);
}

/** The one with id is opened: it is read. */
export function opened(id: string) {
  void markRead([id]);
  dismiss(id);
}

/** Closes those whose request the person has come to: it is on the screen now. */
export function dropOnScreen(path: string, state: State | undefined) {
  const come = (e: Entry) => {
    if (!entries.includes(e)) return;
    if (!e.drawn) void tellShown(e.n.id, e.came);
    remove(e);
  };
  for (const e of entries) {
    const place = placeOf(e.n, path, state);
    // The list may scroll as it opens, so its rows are looked for in the next frame.
    if (place === 'list') whenDrawn(() => isRowInView(requestLink(e.n)) && come(e));
    else if (place === 'page') {
      if (!e.drawn) whenDrawn(() => void tellShown(e.n.id, e.came));
      remove(e);
    }
  }
}

/** Closes those about a request that isn't among the ones that wait, as the state has them. */
export function dropAnswered(waiting: ReadonlySet<string>) {
  keepOnly((e) => !e.n.approval || waiting.has(e.n.approval));
}

const remove = (entry: Entry) => keepOnly((e) => e !== entry);

function keepOnly(keep: (e: Entry) => boolean) {
  const kept = entries.filter(keep);
  if (kept.length === entries.length) return;
  for (const e of entries) if (!kept.includes(e)) stop(e);
  entries = kept;
}

function stop(e: Entry) {
  clearTimeout(e.late);
  clearTimeout(e.timer);
}
