// Connecting to a server from the core's machine, step by step, as the aside of the server form
// shows it: reach the host and see its key (trusting it only on the user's tap, never one that
// changed), find the machine's SSH key (making one only on the user's tap), then sign in with it,
// or with a password once to install it. Each answer belongs to the start it came from: after
// reset() or another start(), a late answer is dropped.
import { ApiError, type Client } from '#lib/api/client.js';
import type { HostKey, Problem } from '#lib/api/types.js';
import { apiClient } from '#lib/state.svelte.js';
import { problemOf } from '../problems.js';
import { Wait } from '../wait.svelte.js';
import { makesKeyAt } from './model.js';

export type Method = 'key' | 'password';

/** What a 429 holds back: connecting (every step it runs), trusting, making a key, a password. */
export type Action = 'connect' | 'trust' | 'make-key' | 'sign-in';

/** A row of the aside: done (a check), working or waiting for the user (a ring), failed (a cross). */
export type ConnectStep =
  | { id: 'reach'; mark: 'working' }
  | { id: 'reach'; mark: 'done'; host: string; port: number }
  | { id: 'reach'; mark: 'failed'; problem: Problem }
  | {
      id: 'host-key';
      mark: 'done';
      kind: 'trusted';
      host: string;
      fingerprint: string;
      keyType: string;
    }
  | { id: 'host-key'; mark: 'done'; kind: 'indirect'; host: string }
  | {
      id: 'host-key';
      mark: 'waiting';
      kind: 'unknown';
      host: string;
      fingerprint: string;
      keyType: string;
      busy: boolean;
      problem?: Problem;
    }
  | { id: 'host-key'; mark: 'working' | 'failed'; kind: 'changed'; host: string; problem?: Problem }
  | { id: 'key'; mark: 'working' }
  | { id: 'key'; mark: 'done'; kind: 'found'; path: string }
  | {
      id: 'key';
      mark: 'waiting';
      kind: 'none' | 'passphrase';
      path: string;
      /** Making a key can help: false when the key with a passphrase is where it would be made. */
      canMake: boolean;
      busy: boolean;
      problem?: Problem;
    }
  | { id: 'key'; mark: 'failed'; kind: 'problem'; problem: Problem }
  | { id: 'sign-in'; mark: 'working' }
  | { id: 'sign-in'; mark: 'done'; kind: 'signed-in' }
  | { id: 'sign-in'; mark: 'failed'; kind: 'key-refused'; offerPassword: boolean }
  | { id: 'sign-in'; mark: 'failed'; kind: 'problem'; problem: Problem }
  | { id: 'password'; mark: 'waiting'; kind: 'asks'; busy: boolean }
  | { id: 'password'; mark: 'failed'; kind: 'refused'; attemptsLeft?: number; busy: boolean }
  | { id: 'password'; mark: 'failed'; kind: 'wait'; busy: boolean }
  | { id: 'password'; mark: 'failed'; kind: 'problem'; problem: Problem; busy: boolean }
  | { id: 'password'; mark: 'done'; kind: 'installed' };

type Row<I extends ConnectStep['id']> = Extract<ConnectStep, { id: I }>;
type SetupClient = Pick<Client, 'get' | 'send'>;
type Result<T> = { ok: true; value: T } | { ok: false; error: unknown; problem: Problem };

const codeOf = (error: unknown) =>
  error instanceof ApiError ? (error.problem.code as string | undefined) : undefined;

export class Connection {
  /** How to sign in: with the machine's key, or with a password once to install it. */
  method: Method = $state('key');
  // The 429 being waited out, and the action it holds back.
  private readonly waiting: Wait;
  private waitAction: Action | undefined = $state();

  private reach: Row<'reach'> | undefined = $state();
  private hostKey: Row<'host-key'> | undefined = $state();
  private key: Row<'key'> | undefined = $state();
  private signInRow: Row<'sign-in'> | undefined = $state();
  private passwordRow: Row<'password'> | undefined = $state();
  private shown: HostKey | undefined = $state();
  private signedInWith: Method | undefined = $state();
  private inflight = $state(0);
  private sshHost = '';
  // Where POST /v1/setup/key makes a key, once GET /v1/setup/key has said.
  private makesAt: string | undefined;
  private generation = 0;
  // What start() was asked to do once signed in: the form's save. Gone after it ran, a reset or
  // another start.
  private then: (() => void) | undefined = $state();
  private readonly client: () => SetupClient;

  constructor(client: () => SetupClient = apiClient, now: () => number = Date.now) {
    this.client = client;
    this.waiting = new Wait(now);
  }

  /** Until when an action waits after a 429, in the clock's milliseconds. */
  get wait(): { until: number; action: Action } | undefined {
    const action = this.waitAction;
    return action && this.waiting.until > 0 ? { until: this.waiting.until, action } : undefined;
  }

  /** The rows of the aside, in order. */
  get steps(): ConnectStep[] {
    const last = (this.signedInWith ?? this.method) === 'key' ? this.signInRow : this.passwordRow;
    return [this.reach, this.hostKey, this.key, last].filter((s) => s !== undefined);
  }

  /** The core signed in to the server: the server can be added. */
  get signedIn(): boolean {
    return this.signedInWith !== undefined;
  }

  /** A request is in flight. */
  get busy(): boolean {
    return this.inflight > 0;
  }

  /**
   * What only the user can give now, when the connection waits for it: trusting the host key,
   * making a key, a password, or the choice of a password once the key is refused.
   */
  get asking(): 'trust' | 'make-key' | 'password' | 'password-offer' | undefined {
    if (this.signedIn) return undefined;
    if (this.hostKey?.kind === 'unknown') return 'trust';
    if (this.key?.mark === 'waiting' && this.key.canMake) return 'make-key';
    if (this.passwordRow && this.passwordRow.kind !== 'installed') return 'password';
    const row = this.signInRow;
    if (row?.mark === 'failed' && row.kind === 'key-refused' && row.offerPassword) {
      return 'password-offer';
    }
    return undefined;
  }

  /** It stopped for good: the user can't go on from the aside, only start again. */
  get failed(): boolean {
    if (this.signedIn || this.asking) return false;
    return this.steps.some((s) => s.mark === 'failed' || (s.id === 'key' && s.mark === 'waiting'));
  }

  /** start() was given something to do once signed in, and it is still on the way. */
  get following(): boolean {
    return this.then !== undefined && !this.failed;
  }

  /** The connection has been started since the last reset. */
  get started(): boolean {
    return this.reach !== undefined;
  }

  /** A password can be used: the host is reached directly (or not reached yet). */
  get passwordAllowed(): boolean {
    return this.shown?.direct !== false;
  }

  /** Seconds left before action may be sent again; 0 when it may. */
  waitLeft(action: Action): number {
    return this.waitAction === action ? this.waiting.left : 0;
  }

  /** Forgets everything, and drops any answer still to come. */
  reset() {
    this.generation++;
    this.inflight = 0;
    this.sshHost = '';
    this.reach = this.hostKey = this.key = undefined;
    this.signInRow = this.passwordRow = undefined;
    this.shown = undefined;
    this.signedInWith = undefined;
    this.waiting.stop();
    this.waitAction = undefined;
    this.then = undefined;
  }

  /**
   * Starts over for sshHost: reaches it and goes on as far as it can without the user. then runs
   * once, when the core has signed in, however long the user took over what it asked for.
   */
  start(sshHost: string, then?: () => void) {
    this.reset();
    this.then = then;
    this.sshHost = sshHost;
    this.reach = { id: 'reach', mark: 'working' };
    void this.reachHost();
  }

  /** Trusts the key the host shows, when it is unknown and the user said so. */
  trust() {
    const row = this.hostKey;
    if (row?.kind !== 'unknown' || row.busy || this.waitLeft('trust') > 0) return;
    void this.trustKey(row);
  }

  /** Makes a key on the core's machine, when it has none it can use and the user said so. */
  makeKey() {
    const row = this.key;
    if (row?.mark !== 'waiting' || !row.canMake || row.busy || this.waitLeft('make-key') > 0) {
      return;
    }
    void this.makeAKey(row);
  }

  /**
   * Signs in once with password to install the machine's key. The password is not kept. False
   * when nothing was sent: no password step, busy, waiting out a 429, or no trusted key.
   */
  signIn(password: string): boolean {
    const row = this.passwordRow;
    const fingerprint = this.trustedFingerprint;
    if (!row || row.kind === 'installed' || row.busy || !fingerprint) return false;
    if (this.waitLeft('sign-in') > 0) return false;
    void this.installKey(row, fingerprint, password);
    return true;
  }

  /** Signs in with a password instead: offered once the key is ready and the host is direct. */
  usePassword() {
    if (!this.passwordAllowed) return;
    this.method = 'password';
    if (this.signedIn || this.key?.mark !== 'done' || !this.trustedFingerprint) return;
    this.passwordRow ??= { id: 'password', mark: 'waiting', kind: 'asks', busy: false };
  }

  /**
   * Signs in with the machine's key instead: checks it once the key is ready, unless send is false
   * (the connection to the core isn't live; Connect checks it later).
   */
  useKey(send = true) {
    this.method = 'key';
    if (!send || this.signedIn || this.key?.mark !== 'done' || this.signInRow) return;
    void this.check();
  }

  // The fingerprint of the host's key once it is trusted: known, or trusted here.
  private get trustedFingerprint(): string | undefined {
    return this.hostKey?.kind === 'trusted' ? this.hostKey.fingerprint : undefined;
  }

  // Sends one request for the current start. Undefined when another start or a reset came first.
  private async call<T>(action: Action, send: (c: SetupClient) => Promise<T>) {
    const generation = this.generation;
    this.inflight++;
    try {
      const value = await send(this.client());
      if (generation !== this.generation) return undefined;
      return { ok: true, value } as Result<T>;
    } catch (error) {
      if (generation !== this.generation) return undefined;
      if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
        this.waitAction = action;
        this.waiting.start(error.retryAfter);
      }
      return { ok: false, error, problem: problemOf(error) } as Result<T>;
    } finally {
      if (generation === this.generation) this.inflight--;
    }
  }

  private async reachHost() {
    const sshHost = this.sshHost;
    const answer = await this.call('connect', (c) =>
      c.send('POST', '/v1/setup/ssh/host-key', { sshHost }),
    );
    if (!answer) return;
    if (!answer.ok) {
      this.reach = { id: 'reach', mark: 'failed', problem: answer.problem };
      return;
    }
    const shown = answer.value;
    this.shown = shown;
    this.reach = { id: 'reach', mark: 'done', host: shown.host, port: shown.port };
    const { host, fingerprint, keyType } = shown;
    if (!shown.direct) {
      // ssh on the core's machine checks the key through the other host; a password can't be used.
      this.hostKey = { id: 'host-key', mark: 'done', kind: 'indirect', host };
      this.method = 'key';
      return this.findKey();
    }
    switch (shown.known) {
      case 'yes':
        this.hostKey = {
          id: 'host-key',
          mark: 'done',
          kind: 'trusted',
          host,
          fingerprint,
          keyType,
        };
        return this.findKey();
      case 'no':
        this.hostKey = {
          id: 'host-key',
          mark: 'waiting',
          kind: 'unknown',
          host,
          fingerprint,
          keyType,
          busy: false,
        };
        return;
      case 'changed':
        // Never trusted over: the check says how to fix it, and the aside stops here.
        this.hostKey = { id: 'host-key', mark: 'working', kind: 'changed', host };
        return this.explainChanged(host);
    }
  }

  private async explainChanged(host: string) {
    const sshHost = this.sshHost;
    const answer = await this.call('connect', (c) =>
      c.send('POST', '/v1/setup/ssh/check', { sshHost }),
    );
    if (!answer) return;
    const problem = answer.ok ? undefined : answer.problem;
    this.hostKey = { id: 'host-key', mark: 'failed', kind: 'changed', host, problem };
  }

  private async trustKey(row: Extract<Row<'host-key'>, { kind: 'unknown' }>) {
    const sshHost = this.sshHost;
    this.hostKey = { ...row, busy: true, problem: undefined };
    const answer = await this.call('trust', (c) =>
      c.send('POST', '/v1/setup/ssh/trust', { sshHost, fingerprint: row.fingerprint }),
    );
    if (!answer) return;
    if (!answer.ok) {
      this.hostKey = { ...row, busy: false, problem: answer.problem };
      return;
    }
    const { host, fingerprint, keyType } = row;
    this.hostKey = { id: 'host-key', mark: 'done', kind: 'trusted', host, fingerprint, keyType };
    return this.findKey();
  }

  private async findKey() {
    const sshHost = this.sshHost;
    this.key = { id: 'key', mark: 'working' };
    const answer = await this.call('connect', (c) =>
      c.get('/v1/setup/key', { query: { sshHost } }),
    );
    if (!answer) return;
    if (answer.ok && answer.value.exists) return this.keyReady(answer.value.path);
    if (answer.ok) {
      this.makesAt = answer.value.path;
      this.key = {
        id: 'key',
        mark: 'waiting',
        kind: 'none',
        path: answer.value.path,
        canMake: true,
        busy: false,
      };
      return;
    }
    if (codeOf(answer.error) === 'setup.key-has-passphrase') {
      const given = answer.problem.data?.path;
      const path = typeof given === 'string' ? given : '';
      this.key = {
        id: 'key',
        mark: 'waiting',
        kind: 'passphrase',
        path,
        // A key made would be the one with the passphrase: the agent is the only way then.
        canMake: !makesKeyAt(path, this.makesAt),
        busy: false,
      };
      return;
    }
    this.key = { id: 'key', mark: 'failed', kind: 'problem', problem: answer.problem };
  }

  private async makeAKey(row: Extract<Row<'key'>, { mark: 'waiting' }>) {
    this.key = { ...row, busy: true, problem: undefined };
    const answer = await this.call('make-key', (c) => c.send('POST', '/v1/setup/key'));
    if (!answer) return;
    if (!answer.ok) {
      this.key = { ...row, busy: false, problem: answer.problem };
      return;
    }
    return this.keyReady(answer.value.path);
  }

  // The machine has a key: sign in with it, or ask for the password to install it.
  private keyReady(path: string) {
    this.key = { id: 'key', mark: 'done', kind: 'found', path };
    if (this.method === 'password' && this.passwordAllowed && this.trustedFingerprint) {
      this.passwordRow = { id: 'password', mark: 'waiting', kind: 'asks', busy: false };
      return;
    }
    this.method = 'key';
    return this.check();
  }

  private async check() {
    const sshHost = this.sshHost;
    this.signInRow = { id: 'sign-in', mark: 'working' };
    const answer = await this.call('connect', (c) =>
      c.send('POST', '/v1/setup/ssh/check', { sshHost }),
    );
    if (!answer) return;
    if (answer.ok) {
      this.signInRow = { id: 'sign-in', mark: 'done', kind: 'signed-in' };
      this.signedInWith = 'key';
      return this.signedInNow();
    }
    if (codeOf(answer.error) === 'ssh.auth-failed') {
      this.signInRow = {
        id: 'sign-in',
        mark: 'failed',
        kind: 'key-refused',
        offerPassword: this.passwordAllowed && !!this.trustedFingerprint,
      };
      return;
    }
    this.signInRow = { id: 'sign-in', mark: 'failed', kind: 'problem', problem: answer.problem };
  }

  private signedInNow() {
    const then = this.then;
    this.then = undefined;
    then?.();
  }

  private async installKey(row: Row<'password'>, fingerprint: string, password: string) {
    const sshHost = this.sshHost;
    this.passwordRow = { ...row, busy: true } as Row<'password'>;
    const answer = await this.call('sign-in', (c) =>
      c.send('POST', '/v1/setup/ssh/install-key', { sshHost, fingerprint, password }),
    );
    if (!answer) return;
    if (answer.ok) {
      this.passwordRow = { id: 'password', mark: 'done', kind: 'installed' };
      this.signedInWith = 'password';
      return this.signedInNow();
    }
    const code = codeOf(answer.error);
    if (code === 'ssh.password-refused') {
      const left = answer.problem.data?.attemptsLeft;
      this.passwordRow = {
        id: 'password',
        mark: 'failed',
        kind: 'refused',
        attemptsLeft: typeof left === 'number' ? left : undefined,
        busy: false,
      };
      return;
    }
    if (code === 'ssh.password-attempts') {
      this.passwordRow = { id: 'password', mark: 'failed', kind: 'wait', busy: false };
      return;
    }
    this.passwordRow = {
      id: 'password',
      mark: 'failed',
      kind: 'problem',
      problem: answer.problem,
      busy: false,
    };
  }
}
