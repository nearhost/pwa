// The notifications shown over the app while it is open, a few at a time. The core gives the app
// three seconds to say that it showed one, and otherwise pushes it. So one is told of as shown only
// once it is drawn on a page in view; whenever that is in doubt nothing is said, and the push comes.
import type { NotificationRecord, State } from '#lib/api/types.js';
import { apiClient, appState } from '#lib/state.svelte.js';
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
  /** How long it still stays, as of since. */
  left: number;
  since: number;
  timer?: ReturnType<typeof setTimeout>;
}

let entries = $state.raw<Entry[]>([]);
let keys = 0;
// Whether the person is at them, so that none goes.
let held = false;

// One that is read, here or elsewhere, or replaced in the list is over.
const current = (e: Entry) => notifications.items.some((n) => n.id === e.n.id && !n.read);

export const banners = {
  /** The high ones first, then as they came. */
  get items(): Banner[] {
    return entries.filter(current);
  },
};

/** Drops, until the returned function is called, those not drawn yet when the app is hidden. */
export function startBanners(): () => void {
  const onVisibility = () => {
    // The core pushes these at once.
    if (document.visibilityState === 'hidden') keepOnly((e) => e.drawn);
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    keepOnly(() => false);
    held = false;
  };
}

/** Takes one that has just come (see startNotifications). */
export function arrived(n: NotificationRecord, { inState }: { inState: boolean }) {
  keepOnly((e) => current(e) || sameSubject(e.n, n));
  const at = entries.findIndex((e) => sameSubject(e.n, n));
  const older = entries[at] as Entry | undefined;
  if (!isWanted(n, inState)) {
    if (older) remove(older);
    return;
  }
  const came = Date.now();
  if (onScreen(n, location.pathname, appState.state)) {
    if (older) remove(older);
    whenDrawn(() => void tellShown(n.id, came));
    return;
  }
  const entry: Entry = { key: older?.key ?? ++keys, n, came, drawn: false, left: stays, since: 0 };
  if (older) {
    clearTimeout(older.timer);
    entries = entries.with(at, entry);
    return;
  }
  if (entries.length >= most) {
    // The oldest that isn't high gives up its place, unless the person is at them. Without a
    // place this one isn't shown, so the core pushes it.
    const gives = held ? undefined : entries.find((e) => !isHigh(e));
    if (!gives) return;
    remove(gives);
  }
  const place = isHigh(entry) ? entries.filter(isHigh).length : entries.length;
  entries = entries.toSpliced(place, 0, entry);
}

const isHigh = (e: Entry) => e.n.priority === 'high';

function isWanted(n: NotificationRecord, inState: boolean): boolean {
  if (push.state !== 'on' || document.visibilityState !== 'visible') return false;
  if (n.read || n.priority === 'low') return false;
  if (n.reason === 'muted' || isMuted(pushSettings(), n)) return false;
  // Behind a dialog it would be neither seen nor in reach.
  if (document.querySelector('dialog[open]')) return false;
  // One that waited for a state read after a reset is late: past the core's wait it was pushed.
  return Date.now() - Date.parse(n.created) <= (inState ? coreWaits : stale);
}

/**
 * Whether the page at path shows the request that n is about: its own page, or the list of all that
 * wait. Only once the state has the request, as before that neither page does.
 */
export function onScreen(
  n: Pick<NotificationRecord, 'approval' | 'event' | 'link'>,
  path: string,
  state: State | undefined,
): boolean {
  const isAt = (own: string) => path === '/waiting' || path === own;
  if (n.approval) {
    return (
      isAt(`/approve/${encodeURIComponent(n.approval)}`) &&
      !!state?.approvals?.some((a) => a.id === n.approval)
    );
  }
  // A project's change has no approval: the project says that it waits.
  if (n.event !== 'requests' || !n.link || !isAt(n.link)) return false;
  return Object.entries(state?.projects ?? {}).some(
    ([name, project]) => project.Pending && n.link === `/change/${encodeURIComponent(name)}`,
  );
}

/** The banner of the one with id is on the page: with the next frame it is shown. */
export function drawn(id: string) {
  const entry = entries.find((e) => e.n.id === id);
  if (!entry || entry.drawn) return;
  // The page had no room for it, or was frozen: it was pushed meanwhile.
  if (Date.now() - entry.came > coreWaits) return remove(entry);
  whenDrawn(() => {
    if (entry.drawn || !entries.includes(entry)) return;
    entry.drawn = true;
    void tellShown(id, entry.came);
    count(entry);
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
  if (on === held) return;
  held = on;
  for (const e of entries) {
    if (!on) count(e);
    else if (e.timer) {
      clearTimeout(e.timer);
      e.timer = undefined;
      e.left -= Date.now() - e.since;
    }
  }
}

function count(e: Entry) {
  if (held || !e.drawn || e.timer || isHigh(e)) return;
  e.since = Date.now();
  e.timer = setTimeout(() => remove(e), e.left);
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
  for (const e of entries.filter((e) => onScreen(e.n, path, state))) {
    if (!e.drawn) whenDrawn(() => void tellShown(e.n.id, e.came));
    remove(e);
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
  for (const e of entries) if (!kept.includes(e)) clearTimeout(e.timer);
  entries = kept;
}
