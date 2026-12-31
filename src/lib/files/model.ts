// The Files section: what agents have had Nearhost serve.

/**
 * Where an address under /documents leads now: rest is what follows /documents/ (decoded), search
 * the query with its ?, if any. A decoded %2F makes segments of its own, so a path with a dot
 * segment, which the browser would resolve to another page, or an empty one, which the core refuses,
 * leads to the list.
 */
export function redirectTarget(rest: string, search: string): string {
  const segments = rest.split('/');
  const document = segments.every((s) => s !== '' && s !== '.' && s !== '..');
  const path = document ? `/d/${segments.map(encodeURIComponent).join('/')}` : '';
  return `/files${path}${search}`;
}
