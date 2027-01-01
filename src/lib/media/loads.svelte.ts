// The loading of a collection's files: few at once, the most urgent first (nextLoads has the
// rules), and what became of each. The page says which it wants and what its elements tell it.
import { SvelteMap } from 'svelte/reactivity';
import { allowance, nextLoads, nextLook, type Queue } from './layout.js';
import { brokeOff, loadsAgain } from './problems.js';

// How long the core may take to say what is wrong with a file.
const answerWait = 15_000;

// How long a file has to have been good before a failure is a new one, in ms. A browser may say
// that it has what it needs just before the request for the rest of it breaks.
const goodFor = 10_000;

export interface Load {
  /** asking: it failed, and the core is asked why, in the place of its request. */
  phase: 'idle' | 'loading' | 'asking' | 'loaded' | 'failed';
  /** Goes up each time it is loaded afresh, and its element with it. */
  attempt: number;
  /** One was made by itself, after a failure that nothing explained, and hasn't proved good yet. */
  second: boolean;
  /** Failed: the status the core gave, undefined without an answer. */
  status?: number;
  /** Failed: its transfer broke, and nothing says that this browser can't show it. */
  broke?: boolean;
}

const idle: Load = { phase: 'idle', attempt: 0, second: false };

/** All by the file's address, which is another each time the set is shown. */
export class Loads {
  #files = new SvelteMap<string, Load>();
  // What only the choosing of loads needs, so nothing renders by it.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  #running = new Map<string, { started: number; moved: number }>();
  // How often each gave up its request, for others or to start afresh, the last to do so last.
  #gaveUp = new Map<string, number>();
  #questions = new Map<string, AbortController>();
  // Since when each has been good, as it was loaded last.
  #goodSince = new Map<string, number>();
  // Those that were good at any time, however often they have been loaded since.
  #wereGood = new Set<string>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  #wanted: string[] = [];
  #sounding: string | undefined;
  #visible = true;
  // When a load last finished or showed progress, or the page was last shown.
  #quietSince = performance.now();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  get(src: string): Load {
    return this.#files.get(src) ?? idle;
  }

  /**
   * The address its element loads. Another attempt has another, since WebKit goes on with the
   * request of an image that is gone, and would give the new one what comes of that.
   */
  address(src: string): string {
    const { attempt } = this.get(src);
    return attempt === 0 ? src : `${src}&attempt=${attempt}`;
  }

  /** Whether its element may be there. */
  has(src: string): boolean {
    const { phase } = this.get(src);
    return phase === 'loading' || phase === 'loaded';
  }

  /** The files to load now, the most urgent first. One that is no longer here gives up its request. */
  want(srcs: string[]) {
    this.#wanted = srcs;
    this.#choose();
  }

  /** The files there are: another set of addresses ends all that was for the old ones. */
  keep(srcs: string[]) {
    for (const src of [...this.#files.keys()]) if (!srcs.includes(src)) this.#drop(src);
    if (this.#sounding && !srcs.includes(this.#sounding)) this.#sounding = undefined;
  }

  /** More of it came. */
  moved(src: string) {
    const run = this.#running.get(src);
    if (run) run.moved = this.#quietSince = performance.now();
  }

  /** Whether the page can be seen: while it can't, what loads goes on, but nothing starts. */
  show(visible: boolean) {
    if (visible === this.#visible) return;
    this.#visible = visible;
    if (visible) this.#quietSince = performance.now();
    this.#choose();
  }

  /** What the page needs of it is here, whoever asked for it. */
  ready(src: string) {
    this.#finish(src);
    // It is told of again at each place that a video goes to.
    if (!this.#goodSince.has(src)) this.#goodSince.set(src, performance.now());
    this.#wereGood.add(src);
    this.#set(src, { phase: 'loaded' });
    this.#choose();
  }

  /** Its element failed. The browser doesn't say why (code is a MediaError's), so the core is asked. */
  async fail(src: string, code?: number) {
    const { phase } = this.get(src);
    if (phase === 'asking' || phase === 'failed') return;
    if (this.#sounding === src) this.#sounding = undefined;
    const now = performance.now();
    this.#running.set(src, { started: this.#running.get(src)?.started ?? now, moved: now });
    this.#set(src, { phase: 'asking', second: this.#isSecond(src) });
    const question = new AbortController();
    this.#questions.set(src, question);
    const timer = setTimeout(() => question.abort(), answerWait);
    let status: number | undefined;
    try {
      const { signal } = question;
      status = (await fetch(src, { method: 'HEAD', cache: 'no-store', signal })).status;
    } catch {
      // No answer: the core or the network is away.
    }
    clearTimeout(timer);
    // It has been started again meanwhile, or is gone.
    if (this.#questions.get(src) !== question) return;
    this.#questions.delete(src);
    const { attempt, second } = this.get(src);
    if (!loadsAgain(status, code, second)) {
      this.#finish(src);
      this.#set(src, { phase: 'failed', status, broke: brokeOff(code, this.#wereGood.has(src)) });
    } else if (this.#visible) {
      const again = performance.now();
      this.#running.set(src, { started: again, moved: again });
      this.#set(src, { phase: 'loading', attempt: attempt + 1, second: true });
    } else {
      // In the queue, until the page is seen.
      this.#finish(src);
      this.#set(src, { phase: 'idle', attempt: attempt + 1, second: true });
    }
    this.#choose();
  }

  /** It was read, but has nothing this browser can show. */
  undecodable(src: string) {
    this.#finish(src);
    this.#set(src, { phase: 'failed', status: 200, broke: false });
    this.#choose();
  }

  /** Loads a file that failed afresh, in its turn. */
  retry(src: string) {
    this.#afresh(src);
    this.#choose();
  }

  /**
   * Loads what failed afresh, and what is being asked about, whose answer may be of a time when
   * the core was away; with all, also what loads now, whose request may never end, and those that
   * gave up have their first allowance again.
   */
  restart(all: boolean) {
    if (all) this.#gaveUp.clear();
    for (const [src, { phase }] of [...this.#files]) {
      if (phase === 'failed' || phase === 'asking') this.#afresh(src);
      else if (all && phase === 'loading' && src !== this.#sounding) this.#afresh(src);
    }
    this.#choose();
  }

  /** A loaded file whose element isn't kept: it loads again when it is wanted. */
  forget(src: string) {
    if (this.get(src).phase !== 'loaded') return;
    this.#set(src, { phase: 'idle', second: this.#isSecond(src) });
  }

  /** A sound started or stopped playing: it holds a stream like any load. */
  sound(src: string, on: boolean) {
    if (on) this.#sounding = src;
    else if (this.#sounding === src) this.#sounding = undefined;
    else return;
    this.#choose();
  }

  /** Ends it all, as the page is left. */
  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    for (const question of this.#questions.values()) question.abort();
    this.#questions.clear();
  }

  #set(src: string, change: Partial<Load>) {
    this.#files.set(src, { ...this.get(src), ...change });
  }

  // Whether another failure would be the second, as the load that was good until now ends.
  #isSecond(src: string): boolean {
    const since = this.#goodSince.get(src) ?? Infinity;
    this.#goodSince.delete(src);
    return this.get(src).second && performance.now() - since < goodFor;
  }

  #finish(src: string) {
    if (this.#running.delete(src)) this.#quietSince = performance.now();
  }

  #afresh(src: string) {
    this.#drop(src, { ...idle, attempt: this.get(src).attempt + 1 });
  }

  // Ends what is under way for it, leaving it as left, or unknown.
  #drop(src: string, left?: Load) {
    this.#questions.get(src)?.abort();
    this.#questions.delete(src);
    this.#running.delete(src);
    this.#gaveUp.delete(src);
    this.#goodSince.delete(src);
    if (left) {
      this.#files.set(src, left);
      return;
    }
    this.#files.delete(src);
    this.#wereGood.delete(src);
  }

  #choose() {
    clearTimeout(this.#timer);
    if (this.#stopped) return;
    const wanted = this.#wanted;
    for (const src of [...this.#running.keys()]) {
      if (wanted.includes(src) || this.get(src).phase !== 'loading') continue;
      this.#running.delete(src);
      this.#set(src, { phase: 'idle' });
    }

    const sounding = this.#sounding;
    const waits = (src: string) => this.get(src).phase === 'idle' && src !== sounding;
    const queue = (): Queue => ({
      running: [...this.#running].map(([src, run]) => ({
        src,
        ...run,
        allowed: allowance(this.#gaveUp.get(src) ?? 0),
        fixed: src === sounding || this.get(src).phase === 'asking',
      })),
      // Those that gave up go behind the rest, the first to do so first.
      waiting: [
        ...wanted.filter((src) => waits(src) && !this.#gaveUp.has(src)),
        ...[...this.#gaveUp.keys()].filter((src) => waits(src) && wanted.includes(src)),
      ],
      quietSince: this.#quietSince,
      visible: this.#visible,
      sounds: sounding && !this.#running.has(sounding) ? 1 : 0,
    });
    const now = performance.now();
    const { start, stop, giveUp } = nextLoads(queue(), now);
    for (const src of stop) {
      this.#running.delete(src);
      this.#set(src, { phase: 'idle' });
    }
    for (const src of giveUp) {
      const times = this.#gaveUp.get(src) ?? 0;
      this.#afresh(src);
      this.#gaveUp.set(src, times + 1);
    }
    for (const src of start) {
      this.#running.set(src, { started: now, moved: now });
      this.#set(src, { phase: 'loading' });
    }

    const next = nextLook(queue(), now);
    if (next !== undefined) this.#timer = setTimeout(() => this.#choose(), next - now + 1);
  }
}
