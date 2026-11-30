// Waiting out a 429: how a wait is written, and a wait that counts down and ends on its own.

/** Seconds as m:ss, rounded up, so a wait never shows 0:00 before it ends. */
export function countdown(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * A wait after a 429 with Retry-After: `left` counts the seconds down while it runs (ticking four
 * times a second), and `onend` is called once it is over. The clock can be given, for tests.
 */
export class Wait {
  private end = $state(0);
  private now = $state(0);
  private timer: ReturnType<typeof setInterval> | undefined;
  private onend: (() => void) | undefined;
  private readonly clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  /** When the wait ends, in the clock's milliseconds; 0 when there is no wait. */
  get until(): number {
    return this.end;
  }

  /** The seconds left, 0 when there is no wait. */
  get left(): number {
    // The tick makes this reactive; the clock makes it exact between ticks.
    void this.now;
    return this.end === 0 ? 0 : Math.max(0, (this.end - this.clock()) / 1000);
  }

  get active(): boolean {
    return this.left > 0;
  }

  /** Waits seconds, then calls onend. A wait already running is replaced. */
  start(seconds: number, onend?: () => void) {
    this.stop();
    this.now = this.clock();
    this.end = this.now + seconds * 1000;
    this.onend = onend;
    this.timer = setInterval(() => {
      this.now = this.clock();
      if (this.now < this.end) return;
      const end = this.onend;
      this.stop();
      end?.();
    }, 250);
  }

  /** Ends the wait now, without calling onend. */
  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.onend = undefined;
    this.end = 0;
  }
}
