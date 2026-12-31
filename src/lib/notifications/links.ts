// The links a notification may carry. A sender wrote them, so each is checked before it is shown
// or opened, by one rule: the core's. The service worker and the pages both use it, so it touches
// no DOM.

// Browsers read a backslash as a slash and drop tabs and line breaks, so either could turn a path
// into another site's address.
const disguised = /[\p{Cc}\\]/u;

/** A path in the app: one leading '/'. */
export function isAppPath(link: string): boolean {
  return link.startsWith('/') && !link.startsWith('//') && !disguised.test(link);
}

/** The host of an external link: http or https, with a host and no user. Else undefined. */
export function linkHost(link: string): string | undefined {
  if (!/^https?:\/\//i.test(link) || disguised.test(link)) return undefined;
  try {
    const url = new URL(link);
    return url.username || url.password ? undefined : url.host;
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
