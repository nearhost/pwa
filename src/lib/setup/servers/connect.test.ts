import { describe, expect, it } from 'vitest';
import { createClient } from '#lib/api/client.js';
import { fakeFetch, json, session } from '#lib/api/testing.js';
import type { HostKey, Problem, SSHKey } from '#lib/api/types.js';
import { Connection, type ConnectStep } from './connect.svelte.js';

const sshHost = 'dev@build.lan';
const keyPath = `GET /api/v1/setup/key?sshHost=${encodeURIComponent(sshHost)}`;

function hostKey(extra: Partial<HostKey> = {}): HostKey {
  return {
    host: 'build.lan',
    port: 22,
    fingerprint: 'SHA256:abc',
    keyType: 'ssh-ed25519',
    known: 'yes',
    direct: true,
    ...extra,
  };
}

function sshKey(extra: Partial<SSHKey> = {}): SSHKey {
  return {
    path: '/home/ecs/.ssh/id_ed25519',
    publicKey: 'ssh-ed25519 AAA',
    fingerprint: 'SHA256:key',
    exists: true,
    ...extra,
  };
}

function refused(status: number, code: string, extra: Partial<Problem> = {}, headers = {}) {
  const body = { error: code, title: code, status, code, ...extra };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...headers },
  });
}

// A deferred answer, for a test that answers after something else happened.
function later() {
  let answer!: (r: Response) => void;
  const promise = new Promise<Response>((resolve) => (answer = resolve));
  return { promise, answer };
}

function core(opts: { hostKey?: HostKey; key?: SSHKey | Response; check?: Response } = {}) {
  const fake = fakeFetch();
  fake.on('GET /api/v1/session', () => json(session()));
  fake.on('POST /api/v1/setup/ssh/host-key', () => json(opts.hostKey ?? hostKey()));
  fake.on(keyPath, () => (opts.key instanceof Response ? opts.key : json(opts.key ?? sshKey())));
  fake.on('POST /api/v1/setup/ssh/check', () => opts.check ?? json({ ok: true }));
  const client = createClient({ fetch: fake.fetch });
  let now = 1_000_000;
  const conn = new Connection(
    () => client,
    () => now,
  );
  return { fake, conn, tick: (ms: number) => (now += ms) };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
async function idle(conn: Connection) {
  for (let i = 0; i < 20 && conn.busy; i++) await settled();
  await settled();
}
const step = (conn: Connection, id: ConnectStep['id']) => conn.steps.find((s) => s.id === id);
const bodies = (fake: ReturnType<typeof fakeFetch>, path: string) =>
  fake.calls.filter((c) => c.path === path).map((c) => JSON.parse(c.body ?? 'null') as unknown);

describe('Connection', () => {
  it('goes from a known host key straight to the key and signs in', async () => {
    const { fake, conn } = core();
    conn.start(sshHost);
    await idle(conn);
    expect(conn.steps).toMatchObject([
      { id: 'reach', mark: 'done', host: 'build.lan', port: 22 },
      { id: 'host-key', mark: 'done', kind: 'trusted', fingerprint: 'SHA256:abc' },
      { id: 'key', mark: 'done', kind: 'found', path: '/home/ecs/.ssh/id_ed25519' },
      { id: 'sign-in', mark: 'done', kind: 'signed-in' },
    ]);
    expect(conn.signedIn).toBe(true);
    expect(fake.count('POST /api/v1/setup/ssh/trust')).toBe(0);
    expect(bodies(fake, '/api/v1/setup/ssh/check')).toEqual([{ sshHost }]);
  });

  it('waits for trust() on an unknown key, then trusts that fingerprint', async () => {
    const { fake, conn } = core({ hostKey: hostKey({ known: 'no' }) });
    fake.on('POST /api/v1/setup/ssh/trust', () => new Response(null, { status: 204 }));
    conn.start(sshHost);
    await idle(conn);
    expect(step(conn, 'host-key')).toMatchObject({ mark: 'waiting', kind: 'unknown' });
    expect(step(conn, 'key')).toBeUndefined();
    expect(fake.count(keyPath)).toBe(0);
    conn.trust();
    await idle(conn);
    expect(bodies(fake, '/api/v1/setup/ssh/trust')).toEqual([
      { sshHost, fingerprint: 'SHA256:abc' },
    ]);
    expect(step(conn, 'host-key')).toMatchObject({ mark: 'done', kind: 'trusted' });
    expect(conn.signedIn).toBe(true);
  });

  it('ends failed on a changed key with the fix the check gives, and offers no trust', async () => {
    const fix = [{ text: 'Remove the old key', command: 'ssh-keygen -R build.lan' }];
    const { fake, conn } = core({
      hostKey: hostKey({ known: 'changed' }),
      check: refused(409, 'ssh.host-key-changed', { fix }),
    });
    conn.start(sshHost);
    await idle(conn);
    const shown = step(conn, 'host-key');
    expect(shown).toMatchObject({ mark: 'failed', kind: 'changed' });
    expect(shown && 'problem' in shown && shown.problem?.fix).toEqual(fix);
    expect(conn.steps.map((s) => s.id)).toEqual(['reach', 'host-key']);
    expect(fake.count('POST /api/v1/setup/ssh/check')).toBe(1);
    conn.trust();
    await idle(conn);
    expect(fake.count('POST /api/v1/setup/ssh/trust')).toBe(0);
    expect(fake.count(keyPath)).toBe(0);
  });

  it('never offers a password for a host reached through another, and still checks the key', async () => {
    const { fake, conn } = core({
      hostKey: hostKey({ direct: false, fingerprint: '', keyType: '', known: 'no' }),
      check: refused(403, 'ssh.auth-failed'),
    });
    conn.method = 'password';
    conn.start(sshHost);
    await idle(conn);
    expect(conn.passwordAllowed).toBe(false);
    expect(conn.method).toBe('key');
    expect(step(conn, 'host-key')).toMatchObject({ mark: 'done', kind: 'indirect' });
    expect(fake.count('POST /api/v1/setup/ssh/check')).toBe(1);
    expect(step(conn, 'sign-in')).toMatchObject({
      mark: 'failed',
      kind: 'key-refused',
      offerPassword: false,
    });
    conn.usePassword();
    expect(conn.method).toBe('key');
    expect(step(conn, 'password')).toBeUndefined();
  });

  it('waits for makeKey() when there is no key, and never makes one unasked', async () => {
    const { fake, conn } = core({ key: sshKey({ exists: false, publicKey: '', fingerprint: '' }) });
    fake.on('POST /api/v1/setup/key', () => json(sshKey({ path: '/home/ecs/.ssh/made' }), 201));
    conn.start(sshHost);
    await idle(conn);
    expect(step(conn, 'key')).toMatchObject({ mark: 'waiting', kind: 'none' });
    expect(fake.count('POST /api/v1/setup/key')).toBe(0);
    expect(fake.count('POST /api/v1/setup/ssh/check')).toBe(0);
    conn.makeKey();
    await idle(conn);
    expect(fake.count('POST /api/v1/setup/key')).toBe(1);
    expect(step(conn, 'key')).toMatchObject({ mark: 'done', path: '/home/ecs/.ssh/made' });
    expect(conn.signedIn).toBe(true);
  });

  it('offers to make a key when the one there has a passphrase', async () => {
    const { conn } = core({
      key: refused(409, 'setup.key-has-passphrase', { data: { path: '/home/ecs/.ssh/id_rsa' } }),
    });
    conn.start(sshHost);
    await idle(conn);
    expect(step(conn, 'key')).toMatchObject({
      mark: 'waiting',
      kind: 'passphrase',
      path: '/home/ecs/.ssh/id_rsa',
      canMake: true,
    });
  });

  it('only points at the ssh agent when the key with a passphrase is where one would be made', async () => {
    const { fake, conn } = core({
      key: refused(409, 'setup.key-has-passphrase', {
        data: { path: '/home/ecs/.ssh/id_ed25519' },
      }),
    });
    conn.start(sshHost);
    await idle(conn);
    expect(step(conn, 'key')).toMatchObject({
      mark: 'waiting',
      kind: 'passphrase',
      path: '/home/ecs/.ssh/id_ed25519',
      canMake: false,
    });
    conn.makeKey();
    await idle(conn);
    expect(fake.count('POST /api/v1/setup/key')).toBe(0);
  });

  it('offers a password once the key is refused, and switches to it', async () => {
    const { conn } = core({ check: refused(403, 'ssh.auth-failed') });
    conn.start(sshHost);
    await idle(conn);
    expect(step(conn, 'sign-in')).toMatchObject({ kind: 'key-refused', offerPassword: true });
    conn.usePassword();
    expect(conn.method).toBe('password');
    expect(step(conn, 'password')).toMatchObject({ mark: 'waiting', kind: 'asks' });
    expect(step(conn, 'sign-in')).toBeUndefined();
  });

  it('keeps the step on password with the attempts left after a refusal', async () => {
    const { fake, conn } = core();
    fake.on('POST /api/v1/setup/ssh/install-key', () =>
      refused(401, 'ssh.password-refused', { data: { attemptsLeft: 2 } }),
    );
    conn.method = 'password';
    conn.start(sshHost);
    await idle(conn);
    expect(fake.count('POST /api/v1/setup/ssh/check')).toBe(0);
    conn.signIn('hunter2');
    await idle(conn);
    expect(step(conn, 'password')).toMatchObject({
      mark: 'failed',
      kind: 'refused',
      attemptsLeft: 2,
    });
    expect(conn.signedIn).toBe(false);
    expect(bodies(fake, '/api/v1/setup/ssh/install-key')).toEqual([
      { sshHost, fingerprint: 'SHA256:abc', password: 'hunter2' },
    ]);
    // The password is in the request only: nothing the connection holds has it.
    expect(JSON.stringify(conn.steps)).not.toContain('hunter2');
  });

  it('signs in with a password that is taken', async () => {
    const { fake, conn } = core();
    fake.on('POST /api/v1/setup/ssh/install-key', () => json({ ok: true }));
    conn.method = 'password';
    conn.start(sshHost);
    await idle(conn);
    conn.signIn('correct');
    await idle(conn);
    expect(step(conn, 'password')).toMatchObject({ mark: 'done', kind: 'installed' });
    expect(conn.signedIn).toBe(true);
  });

  it('waits out a 429 for retryAfter seconds', async () => {
    const { fake, conn, tick } = core();
    fake.on('POST /api/v1/setup/ssh/install-key', () =>
      refused(429, 'ssh.password-attempts', {}, { 'Retry-After': '30' }),
    );
    conn.method = 'password';
    conn.start(sshHost);
    await idle(conn);
    conn.signIn('x');
    await idle(conn);
    expect(step(conn, 'password')).toMatchObject({ mark: 'failed', kind: 'wait' });
    expect(conn.wait).toEqual({ until: 1_000_000 + 30_000, action: 'sign-in' });
    expect(conn.waitLeft('sign-in')).toBe(30);
    tick(12_500);
    expect(conn.waitLeft('sign-in')).toBe(17.5);
    expect(conn.waitLeft('connect')).toBe(0);
    // Sending while it waits sends nothing.
    conn.signIn('y');
    await idle(conn);
    expect(fake.count('POST /api/v1/setup/ssh/install-key')).toBe(1);
    tick(20_000);
    expect(conn.waitLeft('sign-in')).toBe(0);
  });

  it('holds Connect for retryAfter seconds after a rate-limited step', async () => {
    const { fake, conn, tick } = core();
    fake.on('POST /api/v1/setup/ssh/host-key', () =>
      refused(429, 'setup.rate-limited', {}, { 'Retry-After': '20' }),
    );
    conn.start(sshHost);
    await idle(conn);
    expect(step(conn, 'reach')).toMatchObject({
      mark: 'failed',
      problem: { code: 'setup.rate-limited' },
    });
    expect(conn.wait).toEqual({ until: 1_000_000 + 20_000, action: 'connect' });
    expect(conn.waitLeft('connect')).toBe(20);
    expect(conn.waitLeft('sign-in')).toBe(0);
    tick(20_000);
    expect(conn.waitLeft('connect')).toBe(0);
  });

  it('says whether signIn sent anything', async () => {
    const { fake, conn } = core();
    const slow = later();
    fake.on('POST /api/v1/setup/ssh/install-key', () => slow.promise);
    expect(conn.signIn('early')).toBe(false);
    conn.method = 'password';
    conn.start(sshHost);
    await idle(conn);
    expect(conn.signIn('first')).toBe(true);
    // Busy with the first: the second is not sent.
    expect(conn.signIn('second')).toBe(false);
    slow.answer(json({ ok: true }));
    await idle(conn);
    expect(fake.count('POST /api/v1/setup/ssh/install-key')).toBe(1);
  });

  it('switches to the key without checking when told not to send', async () => {
    const { fake, conn } = core();
    conn.method = 'password';
    conn.start(sshHost);
    await idle(conn);
    conn.useKey(false);
    await idle(conn);
    expect(conn.method).toBe('key');
    expect(fake.count('POST /api/v1/setup/ssh/check')).toBe(0);
  });

  it('drops a late answer from before reset()', async () => {
    const { fake, conn } = core();
    const slow = later();
    fake.on('POST /api/v1/setup/ssh/host-key', () => slow.promise);
    conn.start(sshHost);
    await settled();
    expect(step(conn, 'reach')).toMatchObject({ mark: 'working' });
    conn.reset();
    expect(conn.steps).toEqual([]);
    slow.answer(json(hostKey()));
    await settled();
    await settled();
    expect(conn.steps).toEqual([]);
    expect(fake.count(keyPath)).toBe(0);
  });

  it('drops an answer for an older host when started again', async () => {
    const { fake, conn } = core();
    const slow = later();
    fake.on('POST /api/v1/setup/ssh/host-key', (call) =>
      call.body?.includes(sshHost) ? slow.promise : json(hostKey({ host: 'new.lan' })),
    );
    fake.on('GET /api/v1/setup/key?sshHost=new.lan', () => json(sshKey()));
    conn.start(sshHost);
    conn.start('new.lan');
    await idle(conn);
    slow.answer(json(hostKey({ host: 'old.lan' })));
    await idle(conn);
    expect(step(conn, 'reach')).toMatchObject({ host: 'new.lan' });
    expect(fake.count(keyPath)).toBe(0);
  });

  it('shows a host that cannot be reached as a failed step', async () => {
    const { fake, conn } = core();
    fake.on('POST /api/v1/setup/ssh/host-key', () =>
      refused(503, 'ssh.unreachable', { title: 'build.lan did not answer' }),
    );
    conn.start(sshHost);
    await idle(conn);
    expect(conn.steps).toMatchObject([
      { id: 'reach', mark: 'failed', problem: { title: 'build.lan did not answer' } },
    ]);
  });
});
