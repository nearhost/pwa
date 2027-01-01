// The notifications a client keeps, by the core's rules for one (Envelope in its schema): which
// are listed, which are read, and how the history it fetches joins the envelopes that come. And how
// the list says when one came. It touches no DOM.
import type {
  Envelope,
  NotificationEvent,
  NotificationRecord,
  NotificationSource,
  PushSettings,
} from '#lib/api/types.js';
import { openedLabel } from '#lib/documents/model.js';
import type { PushPayload } from './payload.js';

/** What the screens show of one: the core's record, or what a push left on this device. */
export type Shown = Omit<PushPayload, 'v'> & {
  /** Undefined for a pushed one of which it isn't known. */
  read?: boolean;
  /** Which row of Nearhost's own events it is; a pushed one doesn't say. */
  event?: NotificationEvent;
  /** The other machine, for one that the linked core made; a pushed one doesn't say. */
  from?: string;
};

/** What tells a notification from any other: two linked cores may use one ID. */
export interface Ref {
  id: string;
  /** The core that made it. Not known of one that an older version of the app showed. */
  core?: string;
  source?: NotificationSource;
}

/**
 * Whether they are one notification, by the core's rule: one ID from one sender is the same alert
 * on both cores, as it was sent to both.
 */
export function sameRecord(a: Ref, b: Ref): boolean {
  if (a.id !== b.id) return false;
  if (!a.core || !b.core || a.core === b.core) return true;
  return !!a.source && !!b.source && sameSource(a.source, b.source);
}

const sameSource = (a: NotificationSource, b: NotificationSource) =>
  a.kind === b.kind && a.name === b.name;

export interface History {
  /** Newest first. */
  items: NotificationRecord[];
  /** Every ID known to be read, listed or not: one that was read is never unread again. */
  read: ReadonlySet<string>;
}

export const emptyHistory: History = { items: [], read: new Set() };

/** Which of two times is later. Go writes nanoseconds, which Date.parse would drop. */
export function compareCreated(a: string, b: string): number {
  const [secondsA, fractionA] = parts(a);
  const [secondsB, fractionB] = parts(b);
  if (secondsA !== secondsB) return secondsA - secondsB;
  return fractionA === fractionB ? 0 : fractionA > fractionB ? 1 : -1;
}

function parts(iso: string): [number, string] {
  const fraction = /\.(\d+)/.exec(iso)?.[1] ?? '';
  const seconds = Date.parse(iso.replace(/\.\d+/, ''));
  return [Number.isNaN(seconds) ? 0 : seconds, fraction.padEnd(9, '0')];
}

type Listed = Pick<Shown, 'id' | 'core' | 'source' | 'app' | 'key' | 'created'>;

/** Whether they are about the same thing, so that the newer one replaces the other. */
export const sameSubject = (a: Listed, b: Listed) =>
  !!a.key && a.key === b.key && (a.app ?? '') === (b.app ?? '') && sameSource(a.source, b.source);

// n in items: in the place of the one that it is and of an older one about the same thing, or not
// at all when a newer one about it is there.
function put<T extends Listed>(items: T[], n: T): T[] {
  const others = items.filter((i) => !sameRecord(i, n));
  if (others.some((i) => sameSubject(i, n) && compareCreated(i.created, n.created) > 0)) {
    return others;
  }
  const kept = others.filter((i) => !sameSubject(i, n));
  const at = kept.findIndex((i) => compareCreated(i.created, n.created) <= 0);
  return at < 0 ? [...kept, n] : [...kept.slice(0, at), n, ...kept.slice(at)];
}

/** Whether a device with these settings is not to be told of n, by the core's own rule. */
export function isMuted(
  settings: PushSettings | undefined,
  n: Pick<Shown, 'source' | 'app' | 'event'>,
): boolean {
  if (!settings) return false;
  if (n.event && settings.off.includes(n.event)) return true;
  return settings.muted.some(
    ({ source, app, all }) =>
      sameSource(source, n.source) && (all || (app ?? '') === (n.app ?? '')),
  );
}

/** h with these read. */
export function markedRead(h: History, ids: Iterable<string>): History {
  const news = [...ids].filter((id) => !h.read.has(id));
  const read = news.length > 0 ? new Set([...h.read, ...news]) : h.read;
  return {
    read,
    items: h.items.map((n) => (!n.read && read.has(n.id) ? { ...n, read: true } : n)),
  };
}

/** h after envelope, in whatever order envelopes come and however often one does. */
export function applied(h: History, envelope: Envelope): History {
  const { kind, notification, ids } = envelope;
  if (kind === 'read' && ids) return markedRead(h, ids);
  if (kind !== 'notification' || !notification) return h;
  const next = { ...h, items: put(h.items, notification) };
  return markedRead(next, notification.read ? [notification.id] : []);
}

/** The history the core answered with, and then the envelopes that came while it was fetched. */
export function fetched(h: History, answer: NotificationRecord[], since: Envelope[]): History {
  const known = answer.filter((n) => n.read).map((n) => n.id);
  return since.reduce(applied, markedRead({ ...h, items: answer }, known));
}

/**
 * Whether the core's list has n's ID for another notification, of the other core or its own. What
 * the core says of that ID, and is told of it, is then not about n.
 */
export const isAnothers = (h: History, n: Ref): boolean =>
  h.items.some((i) => i.id === n.id && !sameRecord(i, n));

/** Whether n is known to be read. */
export const isRead = (h: History, n: Ref): boolean => h.read.has(n.id) && !isAnothers(h, n);

/** h's list with the pushes kept on this device that it lacks, as while the core is away. */
export function withStored(h: History, stored: PushPayload[]): Shown[] {
  let all: Shown[] = h.items;
  for (const n of stored) {
    if (all.some((i) => sameRecord(i, n))) continue;
    all = put(all, isRead(h, n) ? { ...n, read: true } : n);
  }
  return all;
}

/** When one came: minutes for the last hour, then the time today, then the day. */
export function ageLabel(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  // A few minutes ahead is a clock that differs, not a time to come.
  if (minutes < 1 && minutes >= -5) return 'now';
  if (minutes >= 1 && minutes < 60) return `${minutes} min ago`;
  return openedLabel(iso, now);
}

/** When one came, in full: the time today, else the day and the time. */
export function whenLabel(iso: string, now: Date): string {
  const label = openedLabel(iso, now);
  // On its own day a time is what openedLabel gives.
  const time = openedLabel(iso, new Date(iso));
  return !label || label === time ? label : `${label}, ${time}`;
}
