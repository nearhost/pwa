// Follows the core's event stream: reads GET /v1/state, then GET /v1/events?after=<its seq> as
// server-sent events. A reset envelope, or a gap in the numbers, reads the state again. A dropped
// stream is retried after 1 s, 2 s, 5 s and then every 10 s, each try reading the state first, so
// what a client shows is never older than the stream it follows. A 401 ends it all.
//
// The core sends a `heartbeat` event every 15 s. A stream that has carried no event of any kind
// for 40 s is half-open (an iPad that slept, a network that changed) and counts as dropped. It
// also reconnects at once when the page is shown again after being hidden, and when the browser
// is back online.
import { NotSignedIn, type Client } from './client.js';
import type { Envelope, State } from './types.js';

export type Connection = 'connecting' | 'live' | 'lost' | 'signed-out';

/** How long a state read may take before it counts as a failure. */
export const readTimeout = 8000;

/** After a wake, how long the old status stands before it turns to connecting. */
export const wakeGrace = 400;

/** How long a stream may carry no event (the core's heartbeat is every 15 s) before it is lost. */
export const silenceLimit = 40_000;

/** The waits before each try after a drop; the last one repeats. */
export const backoff = [1000, 2000, 5000, 10000] as const;

interface EventSourceLike {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: 'heartbeat', listener: (event: MessageEvent) => void): void;
  close(): void;
}

export interface EventsOptions {
  client: Client;
  /** A state read at the start, after a reset or a gap, and on each reconnect. */
  onState(state: State): void;
  /**
   * Each envelope the stream carries, in order, once. Returning true reads the state again:
   * envelopes that arrive meanwhile wait, and so a burst of them costs one read. Those the new
   * state already includes still come here, after it, with inState set: the state needs nothing
   * from them, but whoever follows logs or actions does. Returning true for one of those does
   * nothing. Of those that arrive only after such a state, a `config` alone comes here, in the same
   * way: it is about more than the state holds. came is when it arrived, by Date.now(), before any
   * wait here.
   */
  onEnvelope(envelope: Envelope, info: { inState: boolean; came: number }): boolean | void;
  /** A reset arrived; the state is being read again. */
  onReset?(): void;
  /**
   * A stream has opened: the first, one after a drop, and one that quietly took over after a wake,
   * for which onStatus says nothing new.
   */
  onAttached?(): void;
  /** The current stream carried the core's heartbeat: the core answered. */
  onHeartbeat?(): void;
  onStatus?(status: Connection): void;
  signal: AbortSignal;
  EventSource?: new (url: string) => EventSourceLike;
  /** Where visibilitychange comes from; the page's document by default. */
  document?: EventTarget & { readonly visibilityState: DocumentVisibilityState };
  /** Where online comes from; the window by default. */
  window?: EventTarget;
}

export interface Events {
  /**
   * Drops the stream, and any read or wait in progress, and connects again now, as Try again asks:
   * it says connecting until the new stream opens (live) or the try fails (lost). Nothing once
   * signed out or aborted.
   */
  retry(): void;
  /** Whether a stream is open now. */
  attached(): boolean;
}

export function openEvents(opts: EventsOptions): Events {
  const { client, signal } = opts;
  const Source = opts.EventSource ?? globalThis.EventSource;
  let seq = 0;
  // The seq of the last envelope given to onEnvelope, or that the stream began after.
  let given = 0;
  let source: EventSourceLike | undefined;
  // Whether source has opened.
  let opened = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Fires when the stream has been silent for silenceLimit.
  let silence: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  // While the state is read again, envelopes wait here.
  let held: Envelope[] | undefined;
  // When each envelope came.
  const cameAt = new WeakMap<Envelope, number>();
  const give = (envelope: Envelope, inState: boolean) => {
    given = envelope.seq;
    return opts.onEnvelope(envelope, { inState, came: cameAt.get(envelope) ?? Date.now() });
  };
  // Each connection's number. A read or a stream from an older one is ignored when it ends.
  let generation = 0;
  let stopped = false;

  let shown: Connection = 'connecting';
  let grace: ReturnType<typeof setTimeout> | undefined;
  const status = (s: Connection) => {
    clearTimeout(grace);
    if (signal.aborted) return;
    shown = s;
    opts.onStatus?.(s);
  };

  const current = (g: number) => g === generation && !signal.aborted;

  // Reads the state for connection g. False when g has been replaced meanwhile.
  async function load(g: number): Promise<boolean> {
    // A read that hangs (a network that cannot reach the machine) fails after readTimeout.
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new DOMException('The state read took too long', 'TimeoutError')),
      readTimeout,
    );
    let state;
    try {
      state = await client.get('/v1/state', { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
    if (!current(g)) return false;
    seq = state.seq;
    opts.onState(state);
    return true;
  }

  async function connect() {
    const g = ++generation;
    held = undefined;
    try {
      if (!(await load(g))) return;
    } catch (error) {
      if (current(g)) fail(error);
      return;
    }
    given = seq;
    const es = new Source(client.url(`/v1/events?after=${seq}`));
    source = es;
    opened = false;
    heard();
    es.onopen = () => {
      if (source !== es) return;
      heard();
      attempt = 0;
      opened = true;
      status('live');
      opts.onAttached?.();
    };
    es.addEventListener('heartbeat', () => {
      if (source !== es) return;
      heard();
      opts.onHeartbeat?.();
    });
    es.onmessage = (event) => {
      if (source !== es) return;
      heard();
      let envelope: Envelope;
      try {
        envelope = JSON.parse(String(event.data)) as Envelope;
      } catch {
        return;
      }
      cameAt.set(envelope, Date.now());
      receive(envelope);
    };
    es.onerror = () => {
      if (source !== es) return;
      fail();
    };
  }

  // The stream carried something: it is not half-open. Its silence is counted from now.
  function heard() {
    clearTimeout(silence);
    silence = setTimeout(() => fail(), silenceLimit);
  }

  function receive(envelope: Envelope) {
    if (signal.aborted) return;
    if (held) {
      held.push(envelope);
      return;
    }
    if (envelope.kind === 'reset') {
      opts.onReset?.();
      // After a reset the numbers start again: anything the new state includes is news.
      given = -1;
      void resync([], -1);
      return;
    }
    if (envelope.seq <= seq) {
      // A state read while it was on its way has it, but not what else it may be about.
      if (envelope.kind === 'config' && envelope.seq > given) give(envelope, true);
      return;
    }
    if (envelope.seq > seq + 1) {
      void resync([envelope]);
      return;
    }
    seq = envelope.seq;
    if (give(envelope, false) === true) void resync([]);
  }

  // Reads the state again, holding what arrives meanwhile. floor is the seq every envelope up to
  // which was already given to onEnvelope.
  async function resync(waiting: Envelope[], floor = seq) {
    const g = generation;
    held = waiting;
    try {
      if (!(await load(g))) return;
    } catch (error) {
      if (current(g)) fail(error);
      return;
    }
    const replay = held;
    held = undefined;
    const advanced = seq > floor;
    for (const envelope of replay) {
      if (!current(g)) return;
      // An envelope in the replay asked for another read: the rest wait for that one.
      // (receive may have set held since the loop began, which TypeScript cannot see.)
      const waiting = held as Envelope[] | undefined;
      if (waiting) {
        waiting.push(envelope);
        continue;
      }
      if (envelope.kind !== 'reset' && envelope.seq <= seq) {
        // In the state already, but never given out: give it out as such.
        if (envelope.seq > floor) give(envelope, true);
        continue;
      }
      // A gap the read did not close, from a state no newer than before it: reading again at
      // once would only spin. Drop the stream and come back through the backoff.
      if (envelope.kind !== 'reset' && envelope.seq > seq + 1 && !advanced) {
        fail();
        return;
      }
      // A gap after a newer state reads it once more.
      receive(envelope);
    }
  }

  function close() {
    clearTimeout(silence);
    const es = source;
    source = undefined;
    es?.close();
  }

  function fail(error?: unknown) {
    generation++;
    held = undefined;
    close();
    if (signal.aborted) return;
    if (error instanceof NotSignedIn) {
      stopped = true;
      status('signed-out');
      return;
    }
    status('lost');
    const wait = backoff[Math.min(attempt, backoff.length - 1)];
    attempt++;
    clearTimeout(timer);
    timer = setTimeout(() => void connect(), wait);
  }

  // Drops the stream, and any read or wait in progress, and connects again now. Asked by the user,
  // it says connecting at once.
  function reconnect(asked = false) {
    if (stopped || signal.aborted) return;
    clearTimeout(timer);
    close();
    attempt = 0;
    if (asked) {
      status('connecting');
    } else if (shown === 'live') {
      // The stream that looked live may be half-open: unless the new one opens within the grace,
      // say so. Live comes back only from the new stream's onopen.
      clearTimeout(grace);
      grace = setTimeout(() => status('connecting'), wakeGrace);
    }
    void connect();
  }

  const doc = opts.document ?? globalThis.document;
  const win = opts.window ?? (typeof window === 'undefined' ? undefined : window);
  let hidden = doc?.visibilityState === 'hidden';
  const onVisibility = () => {
    if (!doc) return;
    if (doc.visibilityState === 'hidden') {
      hidden = true;
    } else if (hidden) {
      hidden = false;
      reconnect();
    }
  };
  doc?.addEventListener('visibilitychange', onVisibility);
  const onOnline = () => reconnect();
  win?.addEventListener('online', onOnline);

  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    clearTimeout(grace);
    close();
    doc?.removeEventListener('visibilitychange', onVisibility);
    win?.removeEventListener('online', onOnline);
  });

  status('connecting');
  void connect();
  return { retry: () => reconnect(true), attached: () => !!source && opened };
}
