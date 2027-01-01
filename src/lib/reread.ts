// Reading again what the core says may have changed. An envelope of kind `config`, or a reset in
// its place, doesn't say what did, and mostly it is something else: so those that come together
// cost one read, and nobody is told of one that fails.
import { backoff } from './api/events.js';

/** How long the first that asks waits for others. */
const gather = 200;

export interface Rereads {
  /** Has it read again, after wait ms: once for all that ask until then. */
  ask(wait?: number): void;
  /** Ends it: it reads no more. */
  stop(): void;
}

/**
 * Has read called for those that ask, one at a time. One that asks while it runs gets another, as
 * the answer under way may be older. read says whether it was answered: if not, it is tried again
 * at the stream's own pace, until the connection is lost (isLive). Whoever asks as the stream
 * attaches then has it read.
 */
export function rereads(read: () => Promise<boolean>, isLive: () => boolean): Rereads {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Whether the timer is for somebody who asked, not for another try.
  let gathering = false;
  let reading = false;
  let asked = false;
  let tries = 0;
  let stopped = false;

  function ask(wait = gather) {
    if (stopped) return;
    asked = true;
    if (reading || gathering) return;
    tries = 0;
    gathering = true;
    clearTimeout(timer);
    timer = setTimeout(() => void run(), wait);
  }

  async function run() {
    gathering = false;
    asked = false;
    reading = true;
    const answered = await read().catch(() => false);
    reading = false;
    if (stopped) return;
    if (asked) return ask();
    if (answered || !isLive()) return;
    timer = setTimeout(() => void run(), backoff[Math.min(tries++, backoff.length - 1)]);
  }

  return {
    ask,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
