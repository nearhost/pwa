// The Files section: what agents have had Nearhost serve.

/**
 * Where an address under /documents leads now: rest is what follows /documents/ (decoded), search
 * the query with its ?, if any.
 */
export function redirectTarget(rest: string, search: string): string {
  const path = rest ? `/d/${rest.split('/').map(encodeURIComponent).join('/')}` : '';
  return `/files${path}${search}`;
}
