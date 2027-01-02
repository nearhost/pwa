// The links a notification may carry. A sender wrote them, so each is checked before it is shown
// or opened, by one rule: the core's (goodLink in its internal/notify). The service worker and the
// pages both use it, so it touches no DOM.

// What the core takes anywhere in a link: letters, marks, numbers, punctuation, symbols, spaces
// and the two joiners. Control and format characters (a right-to-left override among them), line
// breaks, private-use and unassigned ones are not. Nor is a backslash, which browsers read as a
// slash: as with tabs and line breaks, it could turn a path into another site's address.
const taken = /^[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\u200C\u200D]*$/u;
const clean = (link: string) => taken.test(link) && !link.includes('\\');

/** A path in the app: one leading '/'. */
export function isAppPath(link: string): boolean {
  return link.startsWith('/') && !link.startsWith('//') && clean(link);
}

/**
 * The host of an external link: http or https, with a host and no user. Else undefined.
 *
 * A browser's URL mends much that the core refuses, so what was written is checked first: the host
 * is printable ASCII with no escapes, so that a look-alike (in its xn-- form it shows what it is)
 * is not opened; there is no '@', even with no user before it; and the path and fragment have no
 * broken escape.
 */
export function linkHost(link: string): string | undefined {
  // First: on a line break the expression below would go over a long link again and again.
  if (!clean(link)) return undefined;
  const parts = /^https?:\/\/([^/?#]*)([^?#]*)(?:\?[^#]*)?(.*)$/i.exec(link);
  if (!parts) return undefined;
  const [, authority, path, fragment] = parts;
  if (!/^[!-~]+$/.test(authority) || /^:|[@%{}`]/.test(authority)) return undefined;
  if (/%(?![\da-f]{2})/i.test(path + fragment)) return undefined;
  try {
    return new URL(link).host;
  } catch {
    return undefined;
  }
}

export function isSafeLink(link: string): boolean {
  return isAppPath(link) || linkHost(link) !== undefined;
}

/** link as the address that has iOS open it in Safari; only an external link has one. */
export function safariLink(link: string): string | undefined {
  return linkHost(link) === undefined ? undefined : `x-safari-${link.replace(/^https?/i, lower)}`;
}

const lower = (scheme: string) => scheme.toLowerCase();

/**
 * An app path as it may be opened from a notification: one to the notifications page without its
 * `go`, or a tap on this one would lead to the site of another, which this one never named.
 */
export function withoutGo(path: string): string {
  // Any origin will do: only the path is read. Its spelling is undone as the router undoes it.
  const url = new URL(path, 'https://app.invalid');
  let name: string;
  try {
    name = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '');
  } catch {
    return path;
  }
  if (name !== 'notifications' || !url.searchParams.has('go')) return path;
  url.searchParams.delete('go');
  return `/notifications${url.search}${url.hash}`;
}

/**
 * The query of the notifications page that opens one: by its core too where that is known, as two
 * linked cores may use one ID.
 */
export function openQuery({ id, core }: { id: string; core?: string }): string {
  return `?open=${encodeURIComponent(id)}${core ? `&core=${encodeURIComponent(core)}` : ''}`;
}

/** Where an external link is gone to from the app's own window; undefined for any other link. */
export function wayOut(link: string | undefined, opens: 'safari' | 'direct'): string | undefined {
  if (!link) return undefined;
  if (opens === 'safari') return safariLink(link);
  return linkHost(link) === undefined ? undefined : link;
}
