// What the app knows of the core, kept live: the session, the state and how the connection is.
// The root layout starts it on mount and stops it on destroy.
import type { Client } from '#lib/api/client.js';
import { openEvents, type Connection, type EventsOptions } from '#lib/api/events.js';
import type { Envelope, Session, State } from '#lib/api/types.js';
import { forgetPush } from '#lib/notifications/push.svelte.js';

export type { Connection };

export interface AppState {
  connection: Connection;
  state?: State;
  session?: Session;
  /** When the core last answered anything successfully. */
  lastAnswered?: Date;
  /**
   * When the connection was lost, kept through the tries after it (connecting, lost again) until
   * it is live again; undefined while it hasn't been lost since it was last live.
   */
  lostSince?: Date;
}

export const appState: AppState = $state({ connection: 'connecting' });

/** What a follower of the stream is told with each envelope. */
export interface EnvelopeInfo {
  /** The state already included it when it came, so it changed nothing there. */
  inState: boolean;
  /** When it came, in this device's time: before now when it waited for the state to be read. */
  came: number;
}

type Follower = (envelope: Envelope, info: EnvelopeInfo) => void;

// Who follows the stream is not state anything renders.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const followers = new Set<Follower>();

/**
 * Calls follower with each envelope the stream delivers, in order, once, after the state has taken
 * it in: log lines, opened passthroughs and shown documents included. Resets are not delivered (the
 * state read they lead to is the news). A follower that throws is logged and skipped, so one
 * screen's bug neither stops the others nor the stream. Until the returned function is called.
 */
export function followEnvelopes(follower: Follower): () => void {
  followers.add(follower);
  return () => void followers.delete(follower);
}

type StreamFollower = (why: 'attached' | 'reset') => void;

// eslint-disable-next-line svelte/prefer-svelte-reactivity
const streamFollowers = new Set<StreamFollower>();
// Whether the running state's stream is open now.
let isAttached: (() => boolean) | undefined;

function tellStream(follower: StreamFollower, why: 'attached' | 'reset') {
  try {
    follower(why);
  } catch (error) {
    console.error('a follower of the event stream failed', error);
  }
}

/**
 * Tells follower of the stream itself: 'attached' each time one has opened (the first, one after a
 * drop, and one that took over as the app was shown again, where the connection says live
 * throughout), and 'reset' when the core said that its numbers start again. A stream that is open
 * already is told at once. A follower that throws is logged and skipped. Until the returned
 * function is called.
 */
export function followStream(follower: StreamFollower): () => void {
  streamFollowers.add(follower);
  if (isAttached?.()) tellStream(follower, 'attached');
  return () => void streamFollowers.delete(follower);
}

let current: Client | undefined;
// Ends the running state's stream and reads, leaving what it has.
let endState: (() => void) | undefined;
// Tries the running state's connection again now.
let retryState: (() => void) | undefined;

/** Connects again now, without waiting for the next try: the offline view's Try again. */
export function retry() {
  retryState?.();
}

/**
 * Says this device is signed out, as after it was unpaired, and stops following the core: every
 * request would be answered 401 now. The notifications it kept are deleted. Pairing again loads
 * the app afresh.
 */
export function signOut() {
  appState.connection = 'signed-out';
  endState?.();
  void forgetPush();
}

/** The client the running state talks to the core with; screens send their writes through it. */
export function apiClient(): Client {
  if (!current) throw new Error('the app state has not been started');
  return current;
}

export function startState(
  client: Client,
  opts: { EventSource?: EventsOptions['EventSource'] } = {},
): () => void {
  current = client;
  appState.connection = 'connecting';
  appState.state = undefined;
  appState.session = undefined;
  appState.lastAnswered = undefined;
  appState.lostSince = undefined;

  const controller = new AbortController();
  const { signal } = controller;
  const answered = () => {
    // A new Date each time, never one changed in place, so a plain Date is reactive enough.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    if (!signal.aborted) appState.lastAnswered = new Date();
  };
  // A 401 to any request means this device isn't signed in: say so, and stop the stream, whose
  // drop would otherwise say lost and try again.
  const stopObserving = client.observe({
    answered,
    signedOut: () => {
      if (!signal.aborted) signOut();
    },
  });
  endState = () => controller.abort();

  // Each read's number: an older read that answers after a newer one is ignored.
  let sessionReads = 0;
  // Whether the session has been asked for since the state was last read, and whether to ask for it
  // once the state is read again.
  let sessionAsked = false;
  let sessionDue = false;
  const readSession = () => {
    const n = ++sessionReads;
    sessionAsked = true;
    sessionDue = false;
    return client.session().then(
      (session) => {
        if (!signal.aborted && n === sessionReads) appState.session = session;
      },
      () => {
        // A 401 says signed out through the observer; anything else, the stream finds too.
      },
    );
  };
  void readSession();

  const events = openEvents({
    client,
    signal,
    EventSource: opts.EventSource,
    onState(state) {
      appState.state = state;
      sessionAsked = false;
      if (sessionDue || !appState.session) void readSession();
    },
    onEnvelope(envelope, info) {
      answered();
      // A config applied may switch networking on or off, rename the machine, or say who opens what
      // agents show, the core or the app: the session says.
      // It is read once for all that come together, as the state is: after the state read that
      // the first leads to, or now for one that read already included, unless that has been done.
      if (envelope.kind === 'config') {
        if (!info.inState) sessionDue = true;
        else if (!sessionAsked) void readSession();
      }
      // One the state already includes changes nothing there; without a state, read it.
      let again = false;
      if (!info.inState) again = appState.state ? applyEnvelope(appState.state, envelope) : true;
      for (const follower of followers) {
        try {
          follower(envelope, info);
        } catch (error) {
          console.error('a follower of the event stream failed', error);
        }
      }
      return again;
    },
    onAttached() {
      for (const follower of streamFollowers) tellStream(follower, 'attached');
    },
    onReset() {
      for (const follower of streamFollowers) tellStream(follower, 'reset');
    },
    // A heartbeat is the core answering too; the layout keeps it at most once a minute.
    onHeartbeat: answered,
    onStatus(status) {
      if (status === 'live') answered();
      if (status === 'live' || status === 'signed-out') appState.lostSince = undefined;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never changed in place
      else if (status === 'lost' && !appState.lostSince) appState.lostSince = new Date();
      appState.connection = status;
    },
  });
  retryState = events.retry;
  isAttached = events.attached;

  return () => {
    controller.abort();
    stopObserving();
    if (current === client) {
      endState = undefined;
      retryState = undefined;
      isAttached = undefined;
    }
  };
}

/**
 * Brings state up to date with envelope, which comes next after it, and says whether the state
 * must be read again for the rest: an envelope applied in part (an approval, its end), one that
 * carries no state (a passthrough opened, files shown, a config applied), a server's event
 * (the state of a server's connection is not in its events), a state change of a project the
 * state does not have yet, and one into or out of what the proxy may serve (running, starting,
 * degraded, error), whose network addresses only the state has. The screens that need more of an
 * envelope (logs, opened passthroughs, shown files) take it as they come.
 */
export function applyEnvelope(state: State, envelope: Envelope): boolean {
  state.seq = envelope.seq;
  switch (envelope.kind) {
    case 'approval': {
      const approval = envelope.approval;
      if (approval) {
        const approvals = (state.approvals ?? []).filter((a) => a.id !== approval.id);
        state.approvals = [...approvals, approval];
      }
      return true;
    }
    case 'ended':
      state.approvals = (state.approvals ?? []).filter((a) => a.id !== envelope.id);
      return true;
    case 'opened':
    case 'shown':
    case 'config':
      return true;
    case 'event':
      return envelope.event ? applyEvent(state, envelope.event) : false;
    default:
      return false;
  }
}

type EngineEvent = NonNullable<Envelope['event']>;

function applyEvent(state: State, event: EngineEvent): boolean {
  // A server's event, or the proxy's own: what it changed is only in the state.
  if (!event.Project) return true;
  // A project's log line leaves its state alone.
  if (!event.State) return false;
  const project = state.projects?.[event.Project];
  if (!project) return true;
  const was = project.State;
  project.State = event.State;
  project.Message = reasonOf(event);
  project.Problem = event.Report ?? null;
  // The core gives a route's network address only while the proxy serves the project, so one
  // that starts or stops is read again for its routes. Its new state shows meanwhile.
  return was !== event.State && (served(was) || served(event.State));
}

// The states in which the proxy may serve a project: what it serves changes going in or out. In
// error too: the core keeps a project's site when a forward to it failed, so it may still have a
// network address there, which stopping takes away.
function served(state: EngineEvent['State']): boolean {
  return state === 'running' || state === 'starting' || state === 'degraded' || state === 'error';
}

// The reason in a state change's message, "state: <state>: <reason>"; "" when it gives none.
function reasonOf(event: EngineEvent): string {
  const prefix = `state: ${event.State}`;
  if (event.Message === prefix) return '';
  if (event.Message.startsWith(`${prefix}: `)) return event.Message.slice(prefix.length + 2);
  return event.Report?.title ?? '';
}
