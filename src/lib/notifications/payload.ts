// What a push carries, and what of it the lock screen shows. The service worker and the pages
// both use it, so it touches no DOM.
import type { NotificationSource } from '../api/types.js';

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

/** The host of an http or https link, as the core takes one: with a host, and no user. */
function linkHost(link: string): string | undefined {
  if (!/^https?:\/\//i.test(link)) return undefined;
  try {
    const url = new URL(link);
    return url.username || url.password ? undefined : url.host;
  } catch {
    return undefined;
  }
}

// Browsers read a backslash as a slash and drop tabs and line breaks, so either could turn a path
// into another site's address.
function safeLink(link: string): boolean {
  if (/[\p{Cc}\\]/u.test(link)) return false;
  if (link.startsWith('/')) return !link.startsWith('//');
  return linkHost(link) !== undefined;
}

function parseSource(value: unknown): NotificationSource {
  const source = object(value);
  const name = text(source.name);
  if (!name) return { kind: 'nearhost', name: '' };
  // A kind a newer core added is shown by its name, as a machine is.
  const { kind } = source;
  return { kind: kind === 'nearhost' || kind === 'token' ? kind : 'machine', name };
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
    ...(link && safeLink(link) && { link }),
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

/** Who sent it, in words: "disk-check on studio", "builder via uptime-bot", "Nearhost on leto". */
export function sourceLabel({ app, source }: Pick<PushPayload, 'app' | 'source'>): string {
  const { kind, name } = source;
  if (kind === 'nearhost') return name ? `Nearhost on ${name}` : 'Nearhost';
  if (!app) return name;
  return `${app} ${kind === 'token' ? 'via' : 'on'} ${name}`;
}

/** What showNotification is given for n. */
export function shown(n: PushPayload): { title: string; options: NotificationOptions } {
  const { id, link, approval, source } = n;
  // Where an external link leads is named before it is tapped.
  const host = link && linkHost(link);
  const from = host ? `${sourceLabel(n)} · ${host}` : sourceLabel(n);
  return {
    title: n.title,
    options: {
      body: n.body ? `${n.body}\n${from}` : from,
      // A notification with the same tag takes the old one's place.
      tag: n.key ? `${n.core}:${source.kind}/${source.name}:${n.app ?? ''}:${n.key}` : id,
      data: { id, link, approval },
    },
  };
}
