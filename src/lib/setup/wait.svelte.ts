// Waiting out a 429: how a wait is written, and a wait that counts down and ends on its own.

/** Seconds as m:ss, rounded up, so a wait never shows 0:00 before it ends. */
export function countdown(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * A wait after a 429 with Retry-After: `left` counts the seconds down while it runs (ticking four
 * times a second), and `onend` is called once it is over.
 */
export class Wait {
  private until = $state(0);
  private now = $state(0);
  private timer: ReturnType<typeof setInterval> | undefined;
  private onend: (() => void) | undefined;

  /** The seconds left, 0 when there is no wait. */
  get left(): number {
    return Math.max(0, (this.until - this.now) / 1000);
  }

  get active(): boolean {
    return this.left > 0;
  }

  /** Waits seconds, then calls onend. A wait already running is replaced. */
  start(seconds: number, onend?: () => void) {
    this.stop();
    this.now = Date.now();
    this.until = this.now + seconds * 1000;
    this.onend = onend;
    this.timer = setInterval(() => {
      this.now = Date.now();
      if (this.now < this.until) return;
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
    this.until = 0;
  }
}
