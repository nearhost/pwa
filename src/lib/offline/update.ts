// A new version of the app, offered without closing it. The app's worker doesn't skip waiting over
// an earlier build's (see src/service-worker/index.ts): an open page keeps the worker and cache it
// loaded with. So a new release waits until no page uses the old worker, which for an installed
// app on iOS means swiping it away. The page offers it instead: once a new worker is installed and
// waiting while this page is controlled, a bar says a new version is ready. Reload asks the waiting
// worker to skip waiting, and the page reloads once the new worker controls it. The controller
// changes for other reasons too (the first install claims the page, and the app's worker takes
// over from the old page's /sw.js at once), and the page reloads for neither, nor offers anything
// under the old page's worker. Another tab's Reload changes it too: this page then runs the old
// build under the new worker, whose old cache is gone, so a hidden page reloads at once, and a
// visible one, which may hold what someone typed, says the app was updated in another tab. The page
// that has its own build's worker take over, to turn notifications on
// (#lib/notifications/push-worker.ts), is of that build already: it does neither.
//
// A long-open app checks for a release each time it becomes visible again, at most every
// checkEvery.
import { replacesOldPage } from './requests.js';

/** What the page posts to the waiting worker to have it take over. */
export const skipWaitingMessage = { type: 'skip-waiting' } as const;

/** Whether a message the worker got is the page's ask to skip waiting. */
export function isSkipWaiting(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: unknown }).type === skipWaitingMessage.type
  );
}

// The workers this page had take over as they are of its own build.
const expected = new WeakSet<object>();

/** Says that this page is of worker's build and has it take over: nothing changes for the page. */
export function expectTakeover(worker: object) {
  expected.add(worker);
}

/** How long after a check the next one waits, at the least. */
export const checkEvery = 5 * 60_000;

/**
 * - `none`: no bar.
 * - `ready`: a new version is installed and waiting; Reload moves this page to it.
 * - `updated`: another tab moved to a new version, so this page runs the old build under the new
 *   worker, whose old cache is gone; Reload loads the new build.
 */
export type Offer = 'none' | 'ready' | 'updated';

export interface OfferInput {
  /** Whether a worker is installed and waiting. */
  waiting: boolean;
  /** The script of the worker that controls this page; none on the first install. */
  controller: string | undefined;
  /** Whether the bar was dismissed in this session. */
  dismissed: boolean;
  /** Whether another tab moved this page's worker to a new version. */
  updatedElsewhere: boolean;
}

/** What the bar offers. */
export function offerUpdate({
  waiting,
  controller,
  dismissed,
  updatedElsewhere,
}: OfferInput): Offer {
  if (updatedElsewhere) return 'updated';
  // Under the old page's worker the app's own takes over by itself (it skips waiting over it).
  if (!appWorker(controller)) return 'none';
  return waiting && !dismissed ? 'ready' : 'none';
}

export interface ControllerChange {
  /** Whether this page asked for the new version (its Reload). */
  asked: boolean;
  /** Whether the new worker is of this page's own build (expectTakeover). */
  expected: boolean;
  /** Whether this page already reloaded for a change. */
  reloaded: boolean;
  /** The script of the worker that controlled this page before the change. */
  previous: string | undefined;
  /** Whether the page is hidden. */
  hidden: boolean;
}

/**
 * What a change of controller does: `reload`, `updated` (tell the page another tab updated the
 * app) or `none`. The page reloads once when it asked. A change it didn't ask for from the app's
 * own worker is another tab's Reload: a hidden page reloads at once, a visible one, which may hold
 * what someone typed, is told. An expected one, the first install's claim and the takeover from the
 * old page's /sw.js change nothing.
 */
export function controllerChanged({
  asked,
  expected,
  reloaded,
  previous,
  hidden,
}: ControllerChange): 'reload' | 'updated' | 'none' {
  if (reloaded) return 'none';
  if (asked) return 'reload';
  if (expected || !appWorker(previous)) return 'none';
  return hidden ? 'reload' : 'updated';
}

// Whether a worker's script is the app's own, not none and not the old page's /sw.js.
function appWorker(scriptURL: string | undefined): boolean {
  return !!scriptURL && !replacesOldPage(scriptURL);
}

/** Whether to check for a release now, the page having become visible, last checked at last. */
export function checkDue(last: number, now: number): boolean {
  return now - last >= checkEvery;
}

// The parts of the browser the watcher uses, so it can be tested without one.
export interface WorkerLike {
  state: string;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
}

export interface RegistrationLike {
  waiting: WorkerLike | null;
  installing: WorkerLike | null;
  update(): Promise<unknown>;
  addEventListener(type: 'updatefound', listener: () => void): void;
}

export interface ContainerLike {
  controller: { scriptURL: string } | null;
  ready: Promise<RegistrationLike>;
  addEventListener(type: 'controllerchange', listener: () => void): void;
  removeEventListener(type: 'controllerchange', listener: () => void): void;
}

export interface DocumentLike {
  visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface UpdateEnv {
  container: ContainerLike;
  document: DocumentLike;
  reload: () => void;
  now: () => number;
  storage?: StorageLike;
}

export interface Updates {
  /**
   * Asks the waiting worker to take over, and the page reloads once it does; after another tab's
   * update, reloads.
   */
  apply(): void;
  /** Hides the bar: for the rest of this session, or this page after another tab's update. */
  dismiss(): void;
  stop(): void;
}

const dismissedKey = 'nearhost.updateDismissed';

/** Follows the app's worker, and calls offered with what the bar offers as it changes. */
export function watchUpdates(env: UpdateEnv, offered: (offer: Offer) => void): Updates {
  const { container, document } = env;
  let registration: RegistrationLike | undefined;
  let stopped = false;
  let asked = false;
  let reloaded = false;
  let lastCheck = env.now();
  let dismissed = readDismissed(env.storage);
  let updatedElsewhere = false;
  let controller = container.controller?.scriptURL;

  const decide = () => {
    if (stopped) return;
    offered(
      offerUpdate({
        waiting: !!registration?.waiting,
        controller: container.controller?.scriptURL,
        dismissed,
        updatedElsewhere,
      }),
    );
  };

  const reload = () => {
    reloaded = true;
    env.reload();
  };

  const onControllerChange = () => {
    const previous = controller;
    controller = container.controller?.scriptURL;
    const change = controllerChanged({
      asked,
      expected: !!container.controller && expected.has(container.controller),
      reloaded,
      previous,
      hidden: document.visibilityState === 'hidden',
    });
    if (change === 'reload') return reload();
    if (change === 'updated') updatedElsewhere = true;
    // Or the first install claimed this page, or the app's worker took over from the old page's:
    // offer what is waiting now.
    decide();
  };

  // A new worker, once it is installed and waiting.
  const track = (worker: WorkerLike | null) => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') decide();
    });
  };

  const onVisible = () => {
    if (document.visibilityState !== 'visible' || !registration) return;
    const now = env.now();
    if (!checkDue(lastCheck, now)) return;
    lastCheck = now;
    // Offline, or the core is down: the next time it becomes visible tries again.
    registration.update().catch(() => {});
  };

  container.addEventListener('controllerchange', onControllerChange);
  document.addEventListener('visibilitychange', onVisible);
  void container.ready.then((r) => {
    if (stopped) return;
    registration = r;
    r.addEventListener('updatefound', () => track(r.installing));
    // The browser's own check after the navigation may have found one before this attached: its
    // updatefound has been. One already waiting is offered at once.
    track(r.installing);
    decide();
  });

  return {
    apply() {
      if (updatedElsewhere) return reload();
      const waiting = registration?.waiting;
      if (!waiting) return decide();
      asked = true;
      waiting.postMessage(skipWaitingMessage);
    },
    dismiss() {
      if (updatedElsewhere) {
        // For this page only: another tab's update is said again on the next.
        updatedElsewhere = false;
        return decide();
      }
      dismissed = true;
      try {
        env.storage?.setItem(dismissedKey, '1');
      } catch {
        // Not kept: the bar stays away until the page reloads.
      }
      decide();
    },
    stop() {
      stopped = true;
      container.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}

function readDismissed(storage: StorageLike | undefined): boolean {
  try {
    return storage?.getItem(dismissedKey) === '1';
  } catch {
    return false;
  }
}
