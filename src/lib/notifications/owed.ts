// What the core has still to be told of this device's pushes: of a subscription it should push to,
// or that they are off. It is told again after ever longer waits. Here is when, and whether at all;
// how it is told, and that it is sooner where there is a reason, is in push.svelte.ts.
import { ApiError } from '#lib/api/client.js';

// The seconds before each try; the last repeats. A core that says how long may have it longer, but
// for no more than the last either.
const waits = [1, 2, 5, 10, 30, 60, 300];
const longest = waits[waits.length - 1];

export interface Owed {
  /** Whether there is something the core couldn't be told. */
  readonly owed: boolean;
  /**
   * It couldn't be told, because of error. It is again later, in place of any try there was to be;
   * but not after a refusal, nor unless byItself: then something else has to change first.
   */
  owe(error: unknown, byItself?: boolean): void;
  /** The core knows all that it should. */
  settled(): void;
}

/** Calls tell each time the core is to be told again. If that fails too, it is to say so to owe. */
export function owing(tell: () => void): Owed {
  let owed = false;
  let tries = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  return {
    get owed() {
      return owed;
    },
    owe(error, byItself = true) {
      owed = true;
      clearTimeout(next);
      if (!byItself || isRefusal(error)) return;
      const asked = error instanceof ApiError ? (error.retryAfter ?? 0) : 0;
      const wait = Math.max(waits[Math.min(tries++, waits.length - 1)], Math.min(asked, longest));
      next = setTimeout(tell, wait * 1000);
    },
    settled() {
      owed = false;
      tries = 0;
      clearTimeout(next);
    },
  };
}

/** Whether the core answered that it won't, rather than that it can't for now. */
function isRefusal(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  const { status } = error;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}
