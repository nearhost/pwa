// Whether this device is pushed notifications: turning that on and off, and keeping it on. The
// browser can lose a subscription without a word, while its push service still takes pushes for it,
// so the core can't see that. The app therefore checks its own and sends it again at each launch
// and each time the connection comes back (confirmPush, from the root layout).
import { ApiError } from '#lib/api/client.js';
import type { PushInfo } from '#lib/api/types.js';
import { setNotificationsOffered } from '#lib/settings.js';
import { apiClient, appState } from '#lib/state.svelte.js';
import { flags, forget, setFlags, type Flags } from './stored.js';

/**
 * - `loading`: the core hasn't said yet what this device needs.
 * - `unsupported`: this browser has no push, or the core is too old for it. Nothing is said of it.
 * - `needs-home-screen`: a browser tab on iOS, where only an app on the Home Screen has push.
 * - `not-networked`: the core doesn't serve the network, so it pushes nothing.
 * - `not-paired`: the browser isn't a paired device, and pushes belong to one.
 * - `denied`: the person or the device's settings block them.
 * - `on`: the core pushes to this device's subscription.
 * - `stopped`: they were on, and the browser no longer lets this device subscribe.
 */
export type PushState =
  | 'loading'
  | 'unsupported'
  | 'needs-home-screen'
  | 'not-networked'
  | 'not-paired'
  | 'off'
  | 'denied'
  | 'on'
  | 'stopped';

/** The state, and why the last thing tried failed ('' when it didn't). */
export const push: { state: PushState; error: string } = $state({ state: 'loading', error: '' });

export const blocked = "Notifications are blocked for Nearhost in this device's settings.";

// How long one step may take. What never answers must not hold up the runs behind it.
const stepLimit = 30_000;

// What the core said last. Held so that a tap has the key already: the permission must be asked
// for in the tap itself.
let info: PushInfo | undefined;

// Goes up when the device signs out: a run from before it then changes nothing more.
let signedIn = 0;

// The runs take turns, so a renewal never crosses a turning on or off.
let last: Promise<void> = Promise.resolve();
// The confirmation that hasn't begun, which any further one joins.
let queued: Promise<void> | undefined;

type Run = (current: () => boolean) => Promise<void>;

/** Runs body after the ones before it. A failure body doesn't handle is told as `failed`. */
function inTurn(failed: string, body: Run, since = signedIn): Promise<void> {
  const current = () => since === signedIn;
  last = last.then(async () => {
    if (!current()) return;
    try {
      await body(current);
    } catch (error) {
      if (current()) push.error = because(failed, error);
    }
  });
  return last;
}

/**
 * Reads what the core says of this device's pushes and, if the person wants them, makes sure of
 * the subscription: renews it if it is lost or was made with another key, and sends it either way,
 * which tells the core that it still holds.
 */
export function confirmPush(): Promise<void> {
  if (queued) return queued;
  const run = inTurn("Couldn't check notifications", (current) => {
    queued = undefined;
    return confirm(current);
  });
  queued = run;
  return run;
}

async function confirm(current: () => boolean): Promise<void> {
  let read: PushInfo;
  try {
    read = await answered(apiClient().get('/v1/push'));
  } catch (error) {
    if (!current() || refused(error)) return;
    throw error;
  }
  if (!current()) return;
  info = read;
  if (!read.available) return become('not-networked');
  if (!hasPush()) return become(isIOSTab() ? 'needs-home-screen' : 'unsupported');

  const { wanted } = await flags();
  if (!current()) return;
  if (!wanted) return become(Notification.permission === 'denied' ? 'denied' : 'off');
  if (Notification.permission !== 'granted') return become('stopped');

  let subscription: PushSubscription;
  try {
    subscription = await subscribe(read.publicKey);
  } catch {
    if (current()) become('stopped');
    return;
  }
  if (!current()) return;
  try {
    await tell(subscription);
  } catch (error) {
    if (!current() || refused(error)) return;
    // The browser's side is fine, so nothing has stopped. It is on as long as the core still
    // pushes to this very subscription; the next confirmation tries again.
    become(read.endpoint === subscription.endpoint ? 'on' : 'off');
    throw error;
  }
  if (current()) become('on');
}

/**
 * Turns them on, from a tap: the permission is asked for before anything is awaited, or iOS
 * refuses it. Does nothing until the core has given its key. If it fails, the state stays as it
 * was and `push.error` says why.
 */
export async function turnOn(): Promise<void> {
  if (!info?.available || !hasPush()) return;
  const { publicKey } = info;
  const since = signedIn;
  push.error = '';
  const permission = await Notification.requestPermission();
  await inTurn(
    "Couldn't turn on notifications",
    async (current) => {
      if (permission === 'denied') {
        // Stopped, its bar is where this was tapped, so that is where the reason goes.
        if (push.state === 'stopped') push.error = blocked;
        else become('denied');
      }
      if (permission !== 'granted') return;
      const subscription = await subscribe(publicKey);
      if (!current()) return;
      // Before the core is told: if it can't be, the next confirmation tells it.
      await setFlags({ wanted: true, opens: opens() });
      if (!current()) return;
      try {
        await tell(subscription);
      } catch (error) {
        if (!current() || refused(error)) return;
        throw error;
      }
      if (!current()) return;
      become('on');
      setNotificationsOffered();
    },
    since,
  );
}

/** Turns them off. The core keeps the device's settings. */
export function turnOff(): Promise<void> {
  return inTurn("Couldn't turn off notifications", async (current) => {
    // First, so that an app closed half-way doesn't renew them at its next launch.
    await setFlags({ wanted: false });
    if (!current()) return;
    const unsubscribed = await unsubscribe().then(
      () => true,
      () => false,
    );
    if (!current()) return;
    try {
      await answered(apiClient().send('DELETE', '/v1/push/subscription'));
    } catch (error) {
      if (!current() || refused(error)) return;
      // Either side alone ends them.
      if (unsubscribed) become('off');
      else await setFlags({ wanted: true });
      throw error;
    }
    if (current()) become('off');
  });
}

/**
 * Deletes everything about notifications on this device, as it is signed out. Never rejects, and
 * a run under way writes nothing after it.
 */
export async function forgetPush(): Promise<void> {
  signedIn++;
  queued = undefined;
  info = undefined;
  become('loading');
  try {
    await forget();
  } catch {
    // Storage isn't there, so neither is anything kept.
  }
}

function become(state: PushState) {
  push.state = state;
  push.error = '';
}

/** Takes the answers that say what this device or core can't do, rather than that it failed. */
function refused(error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 409) become('not-paired');
  else if (status === 404 || status === 501) become('unsupported');
  else return false;
  return true;
}

function because(failed: string, error: unknown): string {
  return `${failed}: ${error instanceof Error ? error.message : String(error)}`;
}

/** What promise gives, or a failure with message once stepLimit has passed. */
async function limited<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), stepLimit);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The core's answer; no answer at all says so in words rather than the browser's. */
async function answered<T>(request: Promise<T>): Promise<T> {
  const unreachable = `Can't reach ${appState.session?.machine || 'this machine'}`;
  try {
    return await limited(request, unreachable);
  } catch (error) {
    if (error instanceof TypeError) throw new Error(unreachable, { cause: error });
    throw error;
  }
}

function tell(subscription: PushSubscription): Promise<unknown> {
  const { endpoint, keys } = subscription.toJSON();
  return answered(
    apiClient().send('PUT', '/v1/push/subscription', {
      endpoint: endpoint ?? '',
      auth: keys?.auth ?? '',
      p256dh: keys?.p256dh ?? '',
    }),
  );
}

async function pushManager(): Promise<PushManager> {
  const { serviceWorker } = navigator;
  // Never settles where the worker couldn't be installed.
  return (await limited(serviceWorker.ready, "the app isn't fully installed yet")).pushManager;
}

const noAnswer = "the browser didn't answer";

/** The subscription made with publicKey: the one there is, or a new one. */
async function subscribe(publicKey: string): Promise<PushSubscription> {
  const key = bytes(publicKey);
  const manager = await pushManager();
  const had = await limited(manager.getSubscription(), noAnswer);
  if (had && madeWith(had, key)) return had;
  if (had) await limited(had.unsubscribe(), noAnswer);
  return limited(manager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), noAnswer);
}

async function unsubscribe(): Promise<void> {
  const had = await limited((await pushManager()).getSubscription(), noAnswer);
  if (had) await limited(had.unsubscribe(), noAnswer);
}

/** Whether subscription was made with key; a browser that doesn't tell is taken to say yes. */
function madeWith(subscription: PushSubscription, key: Uint8Array): boolean {
  const made = subscription.options.applicationServerKey;
  if (!made) return true;
  const its = new Uint8Array(made);
  return its.length === key.length && its.every((byte, i) => byte === key[i]);
}

/** The bytes of unpadded base64url. */
function bytes(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function hasPush(): boolean {
  return (
    'serviceWorker' in navigator && 'PushManager' in globalThis && 'Notification' in globalThis
  );
}

const standalone = () => (navigator as Navigator & { standalone?: boolean }).standalone;

/** iOS or iPadOS. An iPad says that it is a Mac, but no Mac has a touch screen. */
function isIOS(): boolean {
  return standalone() !== undefined && navigator.maxTouchPoints > 1;
}

function isIOSTab(): boolean {
  return isIOS() && standalone() === false;
}

/** On iOS an external link leaves the app only through Safari's own scheme. */
function opens(): Flags['opens'] {
  return isIOS() ? 'safari' : 'direct';
}
