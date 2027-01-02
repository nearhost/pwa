// What a push carries, and what of it the lock screen shows. The service worker and the pages
// both use it, so it touches no DOM.
import type { NotificationSource } from '../api/types.js';
import { isSafeLink, linkHost } from './links.js';

export interface PushPayload {
  v: number;
  id: string;
  title: string;
  body?: string;
  /** The body is shorter than the record's, or its link was left out. */
  cut?: boolean;
  link?: string;
  priority: 'low' | 'normal' | 'high';
  app?: string;
  key?: string;
  source: NotificationSource;
  core: string;
  approval?: string;
  created: string;
}

const defaultTitle = 'Nearhost has a notification';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

// Only a source that says it is Nearhost is shown as Nearhost: nothing a sender wrote may pass
// for a message from it. Any other without a kind and a name known here is nobody we can name.
function parseSource(value: unknown): NotificationSource {
  const source = object(value);
  const { kind } = source;
  const name = text(source.name) ?? '';
  // The core's test push gives no name.
  if (kind === 'nearhost') return { kind, name };
  if ((kind === 'machine' || kind === 'token') && name) return { kind, name };
  return { kind: 'machine', name: '' };
}

/**
 * The notification a push carries. It never throws: what is missing, damaged or from a newer
 * version is left out or given a default, so that there is always something to show.
 */
export function parsePush(data: string | undefined): PushPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data ?? '');
  } catch {
    parsed = undefined;
  }
  const p = object(parsed);
  const title = text(p.title);
  const body = text(p.body);
  const link = text(p.link);
  const app = text(p.app);
  const key = text(p.key);
  const approval = text(p.approval);
  const created = text(p.created);
  return {
    v: typeof p.v === 'number' ? p.v : 1,
    id: text(p.id) ?? crypto.randomUUID(),
    title: title?.trim() ? title : defaultTitle,
    ...(body && { body }),
    ...(p.cut === true && { cut: true }),
    ...(link && isSafeLink(link) && { link }),
    priority: p.priority === 'low' || p.priority === 'high' ? p.priority : 'normal',
    ...(app && { app }),
    ...(key && { key }),
    source: parseSource(p.source),
    core: text(p.core) ?? '',
    ...(approval && { approval }),
    // Without a time of its own it is as new as its arrival, so it isn't the first to be dropped.
    created: created && !Number.isNaN(Date.parse(created)) ? created : new Date().toISOString(),
  };
}

// A machine or a token that the user called Nearhost must not read as Nearhost itself.
export function senderName({ kind, name }: NotificationSource): string {
  if (name.trim().toLowerCase() !== 'nearhost') return name;
  return `${name} (${kind === 'token' ? 'a token' : 'a machine'})`;
}

/** A piece of a label: a name that somebody gave, or the words between names. */
export interface LabelPart {
  text: string;
  /** Set apart on the page (<bdi>), as a name may be written in either direction. */
  name?: boolean;
}

/** sourceLabel, with each name apart. */
export function sourceParts({ app, source }: Pick<PushPayload, 'app' | 'source'>): LabelPart[] {
  const { kind, name } = source;
  if (kind === 'nearhost') {
    return name ? [{ text: 'Nearhost on ' }, { text: name, name: true }] : [{ text: 'Nearhost' }];
  }
  const by: LabelPart[] = app ? [{ text: app, name: true }] : [];
  if (!name) return [...by, { text: app ? ' from an unknown sender' : 'Unknown sender' }];
  if (app) by.push({ text: kind === 'token' ? ' via ' : ' on ' });
  return [...by, { text: senderName(source), name: true }];
}

/** Who sent it, in words: "disk-check on studio", "builder via uptime-bot", "Nearhost on leto". */
export const sourceLabel = (n: Pick<PushPayload, 'app' | 'source'>): string =>
  textOf(sourceParts(n));

export const textOf = (parts: LabelPart[]): string => parts.map((p) => p.text).join('');

// renotify is not in TypeScript's NotificationOptions.
type ShownOptions = NotificationOptions & { renotify?: boolean };

/** What showNotification is given for n. */
export function shown(n: PushPayload): { title: string; options: ShownOptions } {
  const { id, core, link, cut, approval, source } = n;
  // Where an external link leads is named before it is tapped.
  const host = link && linkHost(link);
  const from = host ? `${sourceLabel(n)} · ${host}` : sourceLabel(n);
  return {
    title: n.title,
    options: {
      body: n.body ? `${n.body}\n${from}` : from,
      // A notification with the same tag takes the old one's place, and renotify has it heard.
      // Without a key it is the ID's, with a part more, so that no key is taken for an ID. Neither
      // has the core in it: what one sender sent to two linked cores shows once. As JSON, since
      // any part may hold whatever would join them.
      tag: JSON.stringify([source.kind, source.name, n.app ?? '', ...(n.key ? [n.key] : ['', id])]),
      ...(n.key && { renotify: true }),
      data: { id, core, source, link, approval, cut },
    },
  };
}
