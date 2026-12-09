// The project form's small rules: the alias the core makes from a name, the Address field, the
// routes as the aside lists them, what the save approves, and whether a lost save landed.
import { displayPath } from '#lib/paths.js';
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
  if (!home) return displayPath(path);
  if (path === home) return '~';
  return path.startsWith(home + '/') ? `~${path.slice(home.length)}` : displayPath(path);
}

/** Hosts set aside from routes made other than web, by port. */
export type Aside = Record<number, string[]>;

const hostKey = (host: string) => host.trim().toLowerCase();

/** The one web route a folder with no ports gets from the port typed. */
export function webRoute(port: number): SetupRoute {
  return { port, role: 'web', label: 'web', hosts: [] };
}

/** The port typed, or undefined when it isn't a whole number from 1 to 65535. */
export function portOf(text: string): number | undefined {
  const t = text.trim();
  if (!/^\d{1,5}$/.test(t)) return undefined;
  const port = Number(t);
  return port >= 1 && port <= 65535 ? port : undefined;
}

/** Whether the routes have one that is served on the web. */
export function hasWeb(routes: SetupRoute[]): boolean {
  return routes.some((r) => r.role === 'web');
}

/**
 * The routes with route i given role, as the terminal interface does (setRole): a route made
 * other than web keeps its hosts aside, and gets back those still free when made web again; a
 * route made web without hosts becomes the primary (the first web route). Hosts on no other
 * route and not the alias are free.
 */
export function withRole(
  routes: SetupRoute[],
  aside: Aside,
  i: number,
  role: SetupRoute['role'],
  alias = '',
): { routes: SetupRoute[]; aside: Aside } {
  const next = routes.map((r) => ({ ...r, hosts: r.hosts ? [...r.hosts] : r.hosts }));
  const kept = { ...aside };
  const route = next[i];
  const port = route.port;
  const hosts = route.hosts ?? [];
  if (role !== 'web' && hosts.length > 0) {
    kept[port] = hosts;
    route.hosts = null;
  } else if (role === 'web' && hosts.length === 0) {
    const taken = new Set([hostKey(alias)]);
    next.forEach((r, j) => {
      if (j !== i) for (const h of r.hosts ?? []) taken.add(hostKey(h));
    });
    route.hosts = (kept[port] ?? []).filter((h) => !taken.has(hostKey(h)));
    delete kept[port];
  }
  route.role = role;
  if (role === 'web' && (route.hosts ?? []).length === 0) {
    const first = next.findIndex((r) => r.role === 'web');
    if (first >= 0 && first < i) next.splice(first, 0, ...next.splice(i, 1));
  }
  return { routes: next, aside: kept };
}

/**
 * The routes with host added to route i; the same routes when it is empty, already served on any
 * route, or the project's own address (alias).
 */
export function withHost(routes: SetupRoute[], i: number, host: string, alias = ''): SetupRoute[] {
  const text = host.trim();
  if (!text) return routes;
  const have = new Set(routes.flatMap((r) => (r.hosts ?? []).map(hostKey)));
  if (alias.trim()) have.add(hostKey(alias));
  if (have.has(hostKey(text))) return routes;
  return routes.map((r, j) => (j === i ? { ...r, hosts: [...(r.hosts ?? []), text] } : r));
}

/** The routes with host taken off route i. */
export function withoutHost(routes: SetupRoute[], i: number, host: string): SetupRoute[] {
  return routes.map((r, j) =>
    j === i ? { ...r, hosts: (r.hosts ?? []).filter((h) => h !== host) } : r,
  );
}

/**
 * Takes host off route i as the terminal interface allows: only one web route can go without
 * hosts (it is served at the alias), so taking a web route's last host while another has none is
 * refused (the same routes, and why). With none bare, the route that lost its last host becomes
 * the primary.
 */
export function dropHost(
  routes: SetupRoute[],
  i: number,
  host: string,
): { routes: SetupRoute[]; refused?: string } {
  const next = withoutHost(routes, i, host);
  const route = next[i];
  if (route.role !== 'web' || (route.hosts ?? []).length > 0) return { routes: next };
  if (next.some((r, j) => j !== i && r.role === 'web' && (r.hosts ?? []).length === 0)) {
    return { routes, refused: 'Only one web route can go without names.' };
  }
  const first = next.findIndex((r) => r.role === 'web');
  if (first >= 0 && first < i) next.splice(first, 0, ...next.splice(i, 1));
  return { routes: next };
}

/**
 * Whether an edit's save whose answer was lost is in the state. Only a rename shows there: the new
 * name on the project's server and the old one gone. Any other edit looks the same either way.
 */
export function editLanded(state: State, name: string, from: string, server: string): boolean {
  return name !== from && !state.sites?.[from] && landed(state, name, server);
}

/**
 * Whether a removal whose answer was lost is in the state: the project is gone from the sites. It
 * needs the sites to read and the project seen in them before (`knew`), else a state without it
 * would count a removal that never happened.
 */
export function removedFrom(state: State, name: string, knew: boolean): boolean {
  return knew && !!state.sites && !state.sites[name];
}

/**
 * The routes of a folder the agent proposed web port for: when none is web, the route found on
 * that port is made web, or a web route on it is added (as the terminal interface takes it).
 */
export function withProposedWeb(routes: SetupRoute[], port: number): SetupRoute[] {
  if (port <= 0 || hasWeb(routes)) return routes;
  const at = routes.findIndex((r) => r.port === port);
  if (at < 0) return [webRoute(port), ...routes];
  return routes.map((r, i) => (i === at ? { ...r, role: 'web', hosts: [] } : r));
}
