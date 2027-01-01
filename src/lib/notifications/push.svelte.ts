// Whether this device is pushed notifications: turning that on and off, and keeping it on. The
// browser can lose a subscription without a word, while its push service still takes pushes for it,
// so the core can't see that. The app therefore checks its own and sends it again each time its
// stream opens: at launch, when the connection comes back and when the app is shown again
// (confirmPush, from the root layout). In between, the core says when what it told may have
// changed, as when it is linked with another or no longer is (checkPush).
import { version } from '$app/env';
import { ApiError } from '#lib/api/client.js';
import type { PushInfo, PushSettings } from '#lib/api/types.js';
import {
  forgetNotificationsOffered,
  notificationsOffered,
  setNotificationsOffered,
} from '#lib/settings.js';
import { apiClient, appState } from '#lib/state.svelte.js';
import { closeDelivered } from './delivered.js';
import { pushWorker } from './push-worker.js';
import { flags, forget, setFlags, type Flags } from './stored.js';
import { within } from './within.js';

/**
 * - `loading`: the core hasn't said yet what this device needs.
 * - `unsupported`: this browser has no push, or the core is too old for it. Nothing is said of it.
 * - `needs-home-screen`: a browser tab on iOS, where only an app on the Home Screen has push.
 * - `not-networked`: the core doesn't serve the network, so it pushes nothing.
 * - `not-paired`: the browser isn't a paired device, and pushes belong to one.
 * - `through`: this core is linked with another, whose app this device is to have; that one pushes
 *   for both. Nothing is sent from here unless the person asks for it.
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
  | 'through'
  | 'off'
  | 'denied'
  | 'on'
  | 'stopped';

/** The state, and why the last thing tried failed ('' when it didn't). */
export const push: { state: PushState; error: string } = $state({ state: 'loading', error: '' });

export const blocked = "Notifications are blocked for Nearhost in this device's settings.";

// How long one step may take. What never answers must not hold up the runs behind it.
const stepLimit = 30_000;
// How long turning off waits to hear whether they come through another core.
const throughLimit = 5000;
// How long signing out tries to end the browser's subscription.
const endLimit = 5000;

// What the core said last. Held so that a tap has the key already: the permission must be asked
// for in the tap itself.
let info: PushInfo | undefined = $state.raw();

// Whether the person wants them, as this device keeps it: said here once it has been read.
let wanted = $state(false);

/** Whether the person wants them on this device, also while they don't work. */
export const pushWanted = (): boolean => wanted;

/** Every row of Nearhost's own events the core can turn off for a device, in its order. */
export const pushEvents = (): string[] => info?.events ?? [];

/** Whether there is anything to set here: not where the core or the browser has no push. */
export const hasPushSettings = (): boolean =>
  !['unsupported', 'needs-home-screen', 'not-networked', 'not-paired', 'through'].includes(
    push.state,
  );

/** The machine that this device's notifications come through, while the state is `through`. */
export const pushThrough = (): string => info?.through ?? '';

/** Whether they could be turned on here, rather than in another app or browser of the device. */
export const canTurnOn = (): boolean => hasPush();

// Goes up when the device signs out: a run from before it then changes nothing more.
let signedIn = 0;

// The runs take turns, so a renewal never crosses a turning on or off.
let last: Promise<void> = Promise.resolve();
// The confirmation that hasn't begun, which any further one joins.
let queued: Promise<void> | undefined;

// What tryAgain does: the last thing that was tried.
let again: () => Promise<void> = confirmPush;

// A subscription the run under way made. Signed out before it ends, it is ended too.
let made: PushSubscription | undefined;
// The endpoint of the last one made, until the core has it: the next try sends that one.
let unsent = '';

/** Gives what there is to say all the same, if it doesn't fail. */
type Run = (current: () => boolean) => Promise<string | void>;

/**
 * Runs body after the ones before it. A failure body doesn't handle is told as `failed`, and
 * tryAgain then does retry. What was said before stands until then, so that what shows it stays.
 */
function inTurn(
  failed: string,
  retry: () => Promise<void>,
  body: Run,
  since = signedIn,
): Promise<void> {
  const current = () => since === signedIn;
  last = last.then(async () => {
    if (current()) await attempt(failed, retry, body, current);
  });
  return last;
}

async function attempt(
  failed: string,
  retry: () => Promise<void>,
  body: Run,
  current: () => boolean,
): Promise<void> {
  made = undefined;
  again = retry;
  let said: string | void;
  try {
    said = await body(current);
  } catch (error) {
    said = because(failed, error);
  }
  if (current()) push.error = said ?? '';
  if (made && !current()) drop(made);
}

const failedCheck = "Couldn't check notifications";

/**
 * Reads what the core says of this device's pushes and, if the person wants them, makes sure of
 * the subscription: renews it if it is lost or was made with another key, and sends it either way,
 * which tells the core that it still holds.
 */
export function confirmPush(): Promise<void> {
  if (queued) return queued;
  const run = inTurn(failedCheck, confirmPush, (current) => {
    queued = undefined;
    return confirm(current);
  });
  queued = run;
  return run;
}

// The last confirmation got no answer, so what the core said before may no longer hold.
let old = false;

/** Whether what the core said of this device's pushes is from before the last time it was asked. */
export const isPushOld = (): boolean => old;

// What the core has still to be told: of a subscription it should push to, or that they are off.
// That is tried again after these seconds, the last ones over and over, and sooner if the core says
// that its config changed, as the stream attaches, or from a tap.
const waits = [1, 2, 5, 10, 30, 60, 300];
let owed = false;
let tries = 0;
let retry: ReturnType<typeof setTimeout> | undefined;

/** The core knows all that it should. */
function settled() {
  owed = false;
  tries = 0;
  clearTimeout(retry);
}

/** The core couldn't be told, because of error: it is again later, if that may have passed then. */
function owe(error: unknown) {
  owed = true;
  clearTimeout(retry);
  if (error instanceof NoWorker) return;
  const { status, retryAfter = 0 } = error instanceof ApiError ? error : { status: 0 };
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return;
  retryIn(Math.max(waits[Math.min(tries++, waits.length - 1)], Math.min(retryAfter, 300)));
}

function retryIn(seconds: number) {
  retry = setTimeout(() => {
    // Else it is confirmed as the stream attaches.
    if (appState.connection !== 'live') return;
    void checkPush().then((answered) => answered || retryIn(seconds));
  }, seconds * 1000);
}

/**
 * Asks the core whether what it says of this device's pushes is still so, and confirms them only if
 * not: it is asked at any change of the config, and mostly nothing here has changed. Gives whether
 * the core answered; if it didn't, the person isn't told, and whoever called asks again.
 */
export async function checkPush(): Promise<boolean> {
  const since = signedIn;
  const current = () => since === signedIn;
  let answer = true;
  last = last.then(async () => {
    // A core that got push is another program, whose stream is another too.
    if (!current() || push.state === 'unsupported') return;
    const before = saves;
    let read: PushInfo;
    try {
      read = await readPush();
    } catch (error) {
      answer = !current() || refused(error);
      return;
    }
    if (!current() || !isNews(read)) return;
    await attempt(failedCheck, confirmPush, () => confirm(current, { read, before }), current);
  });
  await last;
  return answer;
}

/** Whether read, just answered, is other than what the state goes by. */
function isNews(read: PushInfo): boolean {
  if (!info || old || owed) return true;
  // The refusal of a subscription said so, and the core no longer does.
  if (push.state === 'through' && !read.through) return true;
  return (
    read.available !== info.available ||
    read.publicKey !== info.publicKey ||
    read.endpoint !== info.endpoint ||
    (read.through ?? '') !== (info.through ?? '')
  );
}

/** Tries again what `push.error` is about. From a tap, as turning on asks for the permission. */
export const tryAgain = (): Promise<void> => again();

// An answer just read, and how many saves there were before it.
type Early = { read: PushInfo; before: number };

/** confirmPush's own; by early, if there is one. */
async function confirm(current: () => boolean, early?: Early): Promise<string | void> {
  if (!early) {
    const before = saves;
    try {
      early = { read: await readPush(), before };
    } catch (error) {
      if (!current() || refused(error)) return;
      old = true;
      throw error;
    }
    if (!current()) return;
  }
  old = false;
  try {
    const missed = await confirmBy(early, current);
    if (!current()) return;
    if (!missed) return settled();
    owe(missed.error);
    return because(failedOff, missed.error);
  } catch (error) {
    if (current()) owe(error);
    throw error;
  }
}

/** Gives why the core couldn't be told that they are off, if it had to be. */
async function confirmBy(
  { read, before }: Early,
  current: () => boolean,
): Promise<{ error: unknown } | void> {
  // What a save has told since it was asked is newer than its answer.
  if (info && saves !== before) info = { ...read, settings: info.settings };
  else {
    info = read;
    unsure = false;
  }
  if (!read.available) return become('not-networked');
  if (read.through && (hasPush() || isIOSTab())) return goThrough();
  if (!hasPush()) return become(isIOSTab() ? 'needs-home-screen' : 'unsupported');

  const kept = await storage(flags());
  if (!current()) return;
  // None kept, though the core pushes to this very device: its storage was lost, not turned off.
  // A device that is paired again is a new one, which the core has no endpoint for.
  if (kept.wanted === undefined && read.endpoint) {
    await want(current);
    if (!current()) return;
  } else wanted = kept.wanted === true;
  if (!wanted) {
    // The core missed that they were turned off, and would go on pushing.
    const missed = read.endpoint ? await endOnCore(current) : undefined;
    if (!current() || missed === 'refused') return;
    become(Notification.permission === 'denied' ? 'denied' : 'off');
    return missed;
  }
  if (Notification.permission !== 'granted') return become('stopped');

  let subscription: PushSubscription;
  try {
    subscription = await subscribe(read, current);
  } catch (error) {
    // Anything else failed only for now: the state stays, and the next confirmation tries again.
    if (!(error instanceof SubscribeRefused)) {
      // At launch there is no state to stay, nor once unlinked, and why must be seen.
      if (current() && ['loading', 'through'].includes(push.state)) become('off');
      throw error;
    }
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
  if (!current()) return;
  haveEndpoint(subscription.endpoint);
  turnedOn();
}

/**
 * Turns them on, from a tap: the permission is asked for before anything is awaited, or iOS
 * refuses it. Does nothing until the core has given its key. If it fails, the state stays as it
 * was and `push.error` says why.
 */
export async function turnOn(): Promise<void> {
  if (!info?.available || !hasPush()) return;
  const since = signedIn;
  // Only where the person was told what it means: each comes twice if the other app is here too.
  const anyway = push.state === 'through';
  const failed = "Couldn't turn on notifications";
  again = turnOn;
  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch (error) {
    if (since === signedIn) push.error = because(failed, error);
    return;
  }
  await inTurn(
    failed,
    turnOn,
    async (current) => {
      if (permission === 'denied') {
        // Stopped, its bar is where this was tapped, so that is where the reason goes.
        if (push.state === 'stopped') return blocked;
        become('denied');
      }
      // What the core says now: a confirmation may have read it again since the tap.
      if (permission !== 'granted' || !info?.available) return;
      let subscription: PushSubscription;
      try {
        subscription = await subscribe(info, current);
      } catch (error) {
        // They have been allowed: the next confirmation finishes it, as once the app is reopened.
        if (error instanceof NoWorker && current()) await want(current);
        throw error;
      }
      if (!current()) return;
      // Before the core is told: if it can't be, the next confirmation tells it.
      await want(current);
      if (!current()) return;
      try {
        await tell(subscription, anyway);
      } catch (error) {
        if (!current() || refused(error)) return;
        throw error;
      }
      if (!current()) return;
      haveEndpoint(subscription.endpoint);
      turnedOn();
    },
    since,
  );
}

/** Keeps that the person wants them on this device. */
async function want(current: () => boolean): Promise<void> {
  await storage(setFlags({ wanted: true, opens: opens() }));
  if (current()) wanted = true;
}

const failedOff = "Couldn't turn off notifications";

/** Turns them off, or gives them up where they don't work. The core keeps the device's settings. */
export function turnOff(): Promise<void> {
  return inTurn(failedOff, turnOff, off);
}

/**
 * Declines the offer of them. A turning on that didn't get through to the core is given up, or the
 * next confirmation would finish it.
 */
export function declinePush(): Promise<void> {
  return inTurn(failedOff, turnOff, async (current) => {
    const kept = await storage(flags());
    if (kept.wanted && current()) await off(current);
  });
}

async function off(current: () => boolean): Promise<void> {
  const wasOn = push.state === 'on';
  // First, so that an app closed half-way doesn't renew them at its next launch.
  await storage(setFlags({ wanted: false }));
  if (!current()) return;
  wanted = false;
  unsent = '';
  const unsubscribed = await unsubscribe().then(
    () => true,
    () => false,
  );
  if (!current()) return;
  const missed = await endOnCore(current);
  if (!current() || missed === 'refused') return;
  // Either side alone ends them. With neither they are still on, if they were; any that didn't work
  // are given up all the same, and the next confirmation tells the core.
  if (!missed || unsubscribed || !wasOn) become('off');
  // They may have been on here too: the core has forgotten that, and they come through the other.
  // Waited for a while, so that whoever turned them off has the state that it leads to.
  if (!missed) {
    settled();
    return within(askThrough(), throughLimit, undefined);
  }
  if (!unsubscribed && wasOn) {
    await storage(setFlags({ wanted: true }));
    if (current()) wanted = true;
  } else owe(missed.error);
  throw missed.error;
}

/** Has the core stop pushing here. Gives why it didn't, or 'refused' when the state says that. */
async function endOnCore(
  current: () => boolean,
): Promise<{ error: unknown } | 'refused' | undefined> {
  try {
    await written((signal) =>
      apiClient().send('DELETE', '/v1/push/subscription', undefined, { signal }),
    );
    if (current()) haveEndpoint('');
  } catch (error) {
    return current() && refused(error) ? 'refused' : { error };
  }
}

// ---- the device's settings

export type SettingsChange = (settings: PushSettings) => PushSettings;

// The changes the core hasn't answered yet, oldest first, over the settings it has.
let changes: SettingsChange[] = $state.raw([]);
const settings = $derived(info && changes.reduce((all, change) => change(all), info.settings));

/** This device's choices: the core's, with the changes on their way to it. */
export const pushSettings = (): PushSettings | undefined => settings;

// The saves take turns: each holds all the settings, so one may not pass another.
let lastSave: Promise<unknown> = Promise.resolve();
// How often what the core has was learnt from a save, or was lost with one.
let saves = 0;
// A save got no answer, nor did the question what the core has now: it may have taken it.
let unsure = $state(false);

/** Why a change to the settings isn't there, as a sentence. */
class Unsaved extends Error {
  constructor(
    message: string,
    /** Whether it is there after all can't be told. */
    readonly unsure = false,
  ) {
    super(message);
  }
}

/** What to say of a failed changeSettings; nothing more once the core has said what it has. */
export function failureText(error: unknown): string {
  if (error instanceof Unsaved && error.unsure && !unsure) return '';
  return error instanceof Error ? error.message : '';
}

/**
 * Makes change to this device's settings, at once, and saves it. If that fails, only this change
 * is taken back, and it rejects with why (failureText). Resolves with whether the core has it: not
 * once this device can have no settings, which the state says. change may run more than once, and
 * must leave settings that have it already as they are.
 */
export function changeSettings(change: SettingsChange): Promise<boolean> {
  const since = signedIn;
  changes = [...changes, change];
  const save = lastSave.then(async () => {
    try {
      return await saveNow(change, () => since === signedIn);
    } finally {
      changes = changes.filter((c) => c !== change);
    }
  });
  lastSave = save.catch(() => {});
  return save;
}

async function saveNow(change: SettingsChange, current: () => boolean): Promise<boolean> {
  const failed = "Couldn't save it";
  if (!current() || !info) return false;
  let sent = false;
  try {
    // The whole of the settings is sent, so what the core has must be known.
    if (unsure) await readSettings(current);
    if (!current()) return false;
    const next = change(info.settings);
    sent = true;
    await written((signal) => apiClient().send('PUT', '/v1/push/settings', next, { signal }));
    if (!current()) return false;
    haveSettings(next);
    return true;
  } catch (error) {
    if (!current() || refused(error)) return false;
    if (!sent || error instanceof ApiError) throw new Unsaved(because(failed, error));
    // Its answer was lost, so the core may have taken it all the same.
    saves++;
    unsure = true;
    try {
      await readSettings(current);
    } catch (again) {
      if (!current() || refused(again)) return false;
      throw new Unsaved(because("Can't tell whether it was saved", again), true);
    }
    if (!current()) return false;
    if (has(info.settings, change)) return true;
    throw new Unsaved(because(failed, error));
  }
}

const has = (settings: PushSettings, change: SettingsChange) =>
  JSON.stringify(change(settings)) === JSON.stringify(settings);

async function readSettings(current: () => boolean): Promise<void> {
  const read = await answered(apiClient().get('/v1/push'));
  if (current()) haveSettings(read.settings);
}

function haveSettings(settings: PushSettings) {
  saves++;
  unsure = false;
  if (info) info = { ...info, settings };
}

/**
 * Has the core push a test to this device, and gives what became of it, in words. It is a push
 * like any other, but pushed whatever the settings and with the app open too: the service worker
 * shows it, never the app's own banner.
 */
export async function testPush(): Promise<string> {
  const since = signedIn;
  const machine = appState.session?.machine || 'This machine';
  try {
    const { delivered, reason } = await answered(apiClient().send('POST', '/v1/push/test'));
    if (since !== signedIn) return '';
    if (delivered > 0) return 'Sent. It should arrive in a few seconds.';
    // Before the subscription is sent again, which clears it on the core.
    const why = reason === 'push-failed' ? await lastError() : '';
    if (since !== signedIn) return '';
    // It isn't as this app has it: this finds out, and sends the subscription again.
    void confirmPush();
    if (reason === 'not-networked')
      return `${machine} doesn't serve the network, so it can't push.`;
    if (reason === 'no-devices')
      return `${machine} wasn't set to push to this device. Try again in a moment.`;
    return why
      ? `It couldn't be delivered: ${why}`
      : "It couldn't be delivered to this device's push service.";
  } catch (error) {
    if (since !== signedIn || refused(error)) return '';
    if (error instanceof ApiError && error.status === 429) {
      const wait = error.retryAfter;
      return `Too many requests just now. Try again ${wait ? `in ${wait} seconds` : 'in a minute'}.`;
    }
    return because("Couldn't send a test", error);
  }
}

/** Why the last push to this device failed, as the core keeps it; '' if it can't be had. */
async function lastError(): Promise<string> {
  try {
    const devices = await answered(apiClient().get('/v1/devices'));
    return devices.find((d) => d.name === appState.session?.device)?.push?.last_error ?? '';
  } catch {
    return '';
  }
}

/**
 * Deletes everything about notifications on this device, and ends its subscription, as it is signed
 * out. Never rejects, and a run under way writes nothing after it. Signing out doesn't wait for it.
 */
export async function forgetPush(): Promise<void> {
  signedIn++;
  queued = undefined;
  info = undefined;
  changes = [];
  unsure = false;
  old = false;
  settled();
  unsent = '';
  wanted = false;
  become('loading');
  push.error = '';
  forgetNotificationsOffered();
  // At once, as the app may be closed any moment. What still comes is shown but not kept (keep).
  const emptied = forget().catch(() => {
    // Storage isn't there, so neither is anything kept.
  });
  // A push service may hold pushes for the subscription still; and left alive, each alert would
  // come twice once this browser is paired again.
  await within(unsubscribe(), endLimit, undefined);
  await closeDelivered(() => true);
  await emptied;
}

// How often the core was asked what it says of this device's pushes, and which of those questions
// was the latest to be answered.
let asked = 0;
let heard = 0;

/** What the core says of this device's pushes. */
async function readPush(): Promise<PushInfo> {
  const mine = ++asked;
  const read = await answered(apiClient().get('/v1/push'));
  heard = Math.max(heard, mine);
  return read;
}

/** They come through the other core: none are wanted from this one. */
function goThrough() {
  wanted = false;
  become('through');
}

/** Finds out from the core whether they come through another, and which. Never rejects. */
async function askThrough(): Promise<void> {
  const since = signedIn;
  const mine = asked + 1;
  try {
    const { through } = await readPush();
    // Unless the state has moved on meanwhile, or a later question was answered first: whoever
    // turned them off waits only so long for this, and the core may have been unlinked since.
    if (heard > mine) return;
    if (!through || since !== signedIn || !info) return;
    if (push.state !== 'off' && push.state !== 'through') return;
    info = { ...info, through };
    if (push.state === 'off') goThrough();
  } catch {
    // The next confirmation finds out.
  }
}

/** What was said of another state goes with it; of the same one, a run replaces it at its end. */
function become(state: PushState) {
  if (push.state !== state) push.error = '';
  push.state = state;
}

/** What the core has now, as a write has told. */
function haveEndpoint(endpoint: string) {
  unsent = '';
  // One that has them from here no longer has them through another core.
  if (info) info = { ...info, endpoint, through: endpoint ? undefined : info.through };
}

/** They are on, so the overview's offer of them has been taken, whichever run got this far. */
function turnedOn() {
  settled();
  become('on');
  if (!notificationsOffered()) setNotificationsOffered();
}

/** Takes the answers that say what this device or core can't do, rather than that it failed. */
function refused(error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : 0;
  if (error instanceof ApiError && error.problem.code === 'notify.through-link') {
    // The core joined another since it was asked; the refusal doesn't name that.
    goThrough();
    void askThrough();
  } else if (status === 409) become('not-paired');
  else if (status === 404 || status === 501) become('unsupported');
  else return false;
  return true;
}

function because(failed: string, error: unknown): string {
  return `${failed}: ${error instanceof Error ? error.message : String(error)}`;
}

/** What promise gives, or a failure with message once stepLimit has passed. */
async function limited<T>(
  promise: Promise<T>,
  message: string,
  Late: new (message: string) => Error = Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Late(message)), stepLimit);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

const storage = <T>(promise: Promise<T>) => limited(promise, "this device's storage didn't answer");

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

/** The core's answer to a write. One that took too long must not reach the core after the next. */
async function written<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const end = new AbortController();
  try {
    return await answered(send(end.signal));
  } catch (error) {
    end.abort();
    throw error;
  }
}

/**
 * Sends the subscription. With anyway, this device gets them from here though they come through
 * another core. This core remembers that until it is turned off or joins again, so a renewal never
 * says it: it would undo what joining did to this device.
 */
function tell(subscription: PushSubscription, anyway = false): Promise<unknown> {
  const { endpoint, keys } = subscription.toJSON();
  const body = {
    endpoint: endpoint ?? '',
    auth: keys?.auth ?? '',
    p256dh: keys?.p256dh ?? '',
    ...(anyway && { anyway }),
  };
  return written((signal) => apiClient().send('PUT', '/v1/push/subscription', body, { signal }));
}

function registered(): Promise<ServiceWorkerRegistration> {
  const { serviceWorker } = navigator;
  // Never settles where the worker couldn't be installed.
  return limited(serviceWorker.ready, "the app isn't fully installed yet", NoWorker);
}

const noAnswer = "the browser didn't answer";

/**
 * No worker that would show a push is in charge, nor could one be had now. Looking takes long, and
 * holds up what is tapped meanwhile, so it isn't tried again by itself.
 */
class NoWorker extends Error {}

/** The browser itself doesn't let this device subscribe, and won't if it is asked again. */
class SubscribeRefused extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/**
 * The subscription made with publicKey: the one there is, or a new one, once the worker in charge
 * handles pushes. It is the registration's, so it holds whichever worker comes after. Once signed out it makes
 * none, and a new one that comes too late is ended.
 *
 * With no endpoint on the core the one there is isn't used, unless it was made here and the core
 * couldn't be told yet: the core drops one that its push service has ended, which the browser may
 * not know, and that would be sent back for nothing.
 */
async function subscribe(
  { publicKey, endpoint }: Pick<PushInfo, 'publicKey' | 'endpoint'>,
  current: () => boolean,
): Promise<PushSubscription> {
  const key = bytes(publicKey);
  const registration = await registered();
  await pushWorker(registration, version).catch((error: unknown) => {
    throw new NoWorker(error instanceof Error ? error.message : String(error), { cause: error });
  });
  if (!current()) throw new Error('signed out');
  const manager = registration.pushManager;
  const had = await limited(manager.getSubscription(), noAnswer);
  if (had) {
    const isGood = madeWith(had, key);
    if (isGood && (endpoint || had.endpoint === unsent)) return had;
    const ended = limited(had.unsubscribe(), noAnswer);
    // With the same key the browser gives the one that it wouldn't end, as good as before.
    await (isGood ? ended.catch(() => {}) : ended);
  }
  if (!current()) throw new Error('signed out');
  const making = manager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).then(
    (subscription) => {
      if (current()) {
        made = subscription;
        unsent = subscription.endpoint;
      } else drop(subscription);
      return subscription;
    },
    (error: unknown) => {
      // Such as when its push service can't be reached.
      if ((error as DOMException | null)?.name !== 'NotAllowedError') throw error;
      throw new SubscribeRefused(error);
    },
  );
  return limited(making, noAnswer);
}

function drop(subscription: PushSubscription) {
  // The core has forgotten the device by then, so nothing is lost if this fails.
  subscription.unsubscribe().catch(() => {});
}

async function unsubscribe(): Promise<void> {
  const had = await limited((await registered()).pushManager.getSubscription(), noAnswer);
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

/** On iOS an external link leaves the installed app only through Safari's own scheme. */
export function opens(): Flags['opens'] {
  return isIOS() && !isIOSTab() ? 'safari' : 'direct';
}
