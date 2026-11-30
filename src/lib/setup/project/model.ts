// The project form's small rules: the alias the core makes from a name, the Address field, the
// routes as the aside lists them, what the save approves, and whether a lost save landed.
import type { ApprovalItem, SetupRoute, State } from '#lib/api/types.js';

const maxLabel = 63;

/**
 * The alias the core gives a project called name (config.AliasFor): lower case, each run of other
 * characters a hyphen, with .test. (A name longer than a label the core shortens with a hash; the
 * names check then says what it makes of it.)
 */
export function aliasFor(name: string): string {
  let s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (s === '') s = 'project';
  if (s.length > maxLabel) s = s.slice(0, maxLabel).replace(/-+$/, '');
  return `${s}.test`;
}

/** What the Address field shows of an alias: a .test alias without its .test, else all of it. */
export function fieldTextOf(alias: string): string {
  return alias.toLowerCase().endsWith('.test') ? alias.slice(0, -'.test'.length) : alias;
}

/** The alias the Address field means: a name with no dot is a .test one, a domain is as typed. */
export function aliasOf(text: string): string {
  const t = text.trim();
  if (t === '') return '';
  return t.includes('.') ? t : `${t}.test`;
}

/** An alias as this page shows addresses: a .test alias under domain, which the overview uses. */
export function shownAddress(alias: string, domain: string): string {
  const text = fieldTextOf(alias);
  return text === alias ? alias : `${text}.${domain}`;
}

export type RouteRow =
  { kind: 'web'; host: string; port: number } | { kind: 'loopback'; text: string; port: number };

/**
 * The routes as the aside lists them, one row per host: the first web route at the alias (shown
 * as the overview shows addresses) and its hosts, each other web route at its hosts (or its label
 * when it has none), a loopback route as reachable on the machine only; ignored ones left out.
 */
export function routeRows(
  routes: SetupRoute[] | null | undefined,
  alias: string,
  domain: string,
  machine: string,
): RouteRow[] {
  const rows: RouteRow[] = [];
  let first = true;
  for (const route of routes ?? []) {
    if (route.role === 'loopback') {
      rows.push({ kind: 'loopback', text: `${route.port}, on ${machine} only`, port: route.port });
      continue;
    }
    if (route.role !== 'web') continue;
    const hosts = [
      ...(first && alias ? [shownAddress(alias, domain)] : []),
      ...(route.hosts ?? []),
    ];
    first = false;
    if (hosts.length === 0) hosts.push(route.label || 'web');
    for (const host of hosts) rows.push({ kind: 'web', host, port: route.port });
  }
  return rows;
}

/** The keys a save sends in `approve` for the items shown. */
export function approveKeys(items: ApprovalItem[] | null | undefined): string[] {
  return (items ?? []).map((item) => item.key);
}

/** What serving a host that has a public address hides, or undefined for any other item. */
export function publicAddressSentence(item: ApprovalItem, machine: string): string | undefined {
  if (item.kind !== 'host' || !item.host || !item.publicAddress) return undefined;
  return `${item.host} also has a public address, ${item.publicAddress}. Serving it here hides that site on ${machine}.`;
}

/** Whether a save whose answer was lost is in the state: the project there, on that server. */
export function landed(state: State, name: string, server: string): boolean {
  const site = state.sites?.[name];
  return !!site && (site.server || 'local') === server;
}

/** A folder as the form shows it: under the home folder with ~. */
export function tilde(path: string, home: string | undefined): string {
  if (!home) return path;
  if (path === home) return '~';
  return path.startsWith(home + '/') ? `~${path.slice(home.length)}` : path;
}
