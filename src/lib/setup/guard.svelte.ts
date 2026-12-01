// The discard guard: leaving a form that has changes asks first. The decision lives here, apart
// from the dialog (DiscardGuard.svelte) and from SvelteKit, so it can be tested.

/** What the guard needs of a navigation (SvelteKit's BeforeNavigate has it). */
export interface Leaving {
  cancel(): void;
  to: { url: URL } | null;
  /** The page itself is going: a reload, a close or a link out of the app. */
  willUnload: boolean;
}

export class DiscardGate {
  /** The question is on screen. */
  asking = $state(false);

  private held: URL | undefined;
  private allowed = false;
  private readonly dirty: () => boolean;
  private readonly go: (to: string) => Promise<unknown>;

  private readonly onask: (() => void) | undefined;

  constructor(dirty: () => boolean, go: (to: string) => Promise<unknown>, onask?: () => void) {
    this.dirty = dirty;
    this.go = go;
    this.onask = onask;
  }

  intercept(leaving: Leaving) {
    if (this.allowed || !this.dirty()) return;
    // The browser asks in its own words before it unloads the page; the question can't go further.
    if (leaving.willUnload || !leaving.to) {
      leaving.cancel();
      return;
    }
    leaving.cancel();
    this.held = leaving.to.url;
    this.asking = true;
    this.onask?.();
  }

  keep() {
    this.asking = false;
    this.held = undefined;
  }

  discard() {
    const to = this.held;
    this.asking = false;
    this.held = undefined;
    if (!to) return;
    // Going there is the one navigation this guard lets by, until it completes or fails.
    this.allowed = true;
    const reset = () => {
      this.allowed = false;
    };
    try {
      void this.go(to.pathname + to.search + to.hash).then(reset, reset);
    } catch (error) {
      reset();
      throw error;
    }
  }
}
