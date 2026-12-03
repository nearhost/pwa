// The server form's small rules: what this device is called in the intro, how a host key is
// written, where a key would be made, the port field, and where the form goes once the server is
// added.

import { machineHash } from '#lib/overview/model.js';

/**
 * What this device is, as the core's pairing guesses it (internal/proxy/pair.go): an iPad, also
 * one in desktop mode, which says it is a Mac but has a touch screen; a phone; else a device.
 */
export function deviceOf(userAgent: string, maxTouchPoints: number): 'iPad' | 'phone' | 'device' {
  if (userAgent.includes('iPad')) return 'iPad';
  if (userAgent.includes('Macintosh') && maxTouchPoints > 1) return 'iPad';
  if (userAgent.includes('iPhone')) return 'phone';
  if (userAgent.includes('Android') && userAgent.includes('Mobile')) return 'phone';
  return 'device';
}

/**
 * Whether path is where POST /v1/setup/key makes a key (~/.ssh/id_ed25519): the path
 * GET /v1/setup/key gave when one is known, else that file in any home folder (on Windows too).
 */
export function makesKeyAt(path: string, known?: string): boolean {
  if (!path) return false;
  if (known) return path === known;
  // Windows writes it with backslashes, and its drive letter in either case.
  const p = path.replace(/\\/g, '/').toLowerCase();
  return p === '~/.ssh/id_ed25519' || p.endsWith('/.ssh/id_ed25519');
}

/** A host key's type as ssh shows it beside a fingerprint: ssh-ed25519 is ED25519. */
export function keyTypeOf(keyType: string): string {
  return keyType.replace(/^ssh-/, '').toUpperCase();
}

/** The account ssh signs in to: user@host, or the host alone when no user is given. */
export function account(user: string, host: string): string {
  return user ? `${user}@${host}` : host;
}

/** The Port field as a port: '' when empty (22), undefined when it is not a port. */
export function portOf(text: string): number | '' | undefined {
  const t = text.trim();
  if (t === '') return '';
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= 65535 ? n : undefined;
}

/**
 * Where the form goes once the server is added: the server on the overview, or with then=project
 * back to the project form with the new server chosen.
 */
export function afterAdd(
  name: string,
  then: string | null,
): { path: '/'; hash: string } | { path: '/add/project'; search: string } {
  if (then === 'project') {
    return { path: '/add/project', search: `?${new URLSearchParams({ server: name })}` };
  }
  return { path: '/', hash: machineHash(name) };
}

/**
 * Whether saving the form first checks that the core can sign in: every add, and an edit that
 * moved the SSH host; not when the connection to this place already signed in in this form.
 */
export function needsCheck(
  mode: 'add' | 'edit',
  savedSshHost: string | undefined,
  sshHost: string,
  signedIn: boolean,
): boolean {
  if (signedIn) return false;
  return mode === 'add' || sshHost !== savedSshHost;
}
