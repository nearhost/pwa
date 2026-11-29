// A new version of the app, offered without closing it. The app's worker doesn't skip waiting over
// an earlier build's (see src/service-worker/index.ts): an open page keeps the worker and cache it
// loaded with. So a new release waits until no page uses the old worker, which for an installed
// app on iOS means swiping it away. The page offers it instead: once a new worker is installed and
// waiting while this page is controlled, a bar says a new version is ready. Reload asks the waiting
// worker to skip waiting, and the page reloads once the new worker controls it. The controller
// changes for other reasons too (the first install claims the page, and the app's worker takes
// over from the old page's /sw.js at once), and the page reloads for none of them.
//
// A long-open app checks for a release each time it becomes visible again, at most every
// checkEvery.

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

/** How long after a check the next one waits, at the least. */
export const checkEvery = 5 * 60_000;

export interface OfferInput {
  /** Whether a worker is installed and waiting. */
  waiting: boolean;
  /** Whether a worker controls this page: none on the first install, which is the new one. */
  controlled: boolean;
  /** Whether the bar was dismissed in this session. */
  dismissed: boolean;
}

/** Whether to offer the new version. */
export function offerUpdate({ waiting, controlled, dismissed }: OfferInput): boolean {
  return waiting && controlled && !dismissed;
}

/**
 * Whether to reload on the controller changing: only when this page asked for the new version,
 * and once.
 */
export function reloadOnControllerChange({
  asked,
  reloaded,
}: {
  asked: boolean;
  reloaded: boolean;
}): boolean {
  return asked && !reloaded;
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
  controller: unknown;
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
  /** Asks the waiting worker to take over; the page reloads once it does. */
  apply(): void;
  /** Hides the bar for the rest of this session. */
  dismiss(): void;
  stop(): void;
}

const dismissedKey = 'nearhost.updateDismissed';

/** Follows the app's worker, and calls offered with whether to offer a new version as it changes. */
export function watchUpdates(env: UpdateEnv, offered: (offer: boolean) => void): Updates {
  const { container, document } = env;
  let registration: RegistrationLike | undefined;
  let stopped = false;
  let asked = false;
  let reloaded = false;
  let lastCheck = env.now();
  let dismissed = readDismissed(env.storage);

  const decide = () => {
    if (stopped) return;
    offered(
      offerUpdate({
        waiting: !!registration?.waiting,
        controlled: !!container.controller,
        dismissed,
      }),
    );
  };

  const onControllerChange = () => {
    if (reloadOnControllerChange({ asked, reloaded })) {
      reloaded = true;
      env.reload();
      return;
    }
    // Another page took the new version, or the first install claimed this one: offer what is
    // waiting now.
    decide();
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
    r.addEventListener('updatefound', () => {
      const worker = r.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed') decide();
      });
    });
    decide();
  });

  return {
    apply() {
      const waiting = registration?.waiting;
      if (!waiting) return decide();
      asked = true;
      waiting.postMessage(skipWaitingMessage);
    },
    dismiss() {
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
