// The loading of a collection's files: few at once, the most urgent first (nextLoads has the
// rules), and what became of each. The page says which it wants and what its elements tell it.
import { SvelteMap } from 'svelte/reactivity';
import { nextLoads, nextLook, type Running, type Waiting } from './layout.js';
import { loadsAgain } from './problems.js';

// How long the core may take to say what is wrong with a file.
const answerWait = 15_000;

export interface Load {
  /** asking: it failed, and the core is asked why, in the place of its request. */
  phase: 'idle' | 'loading' | 'asking' | 'loaded' | 'failed';
  /** Goes up each time it is loaded afresh, and its element with it. */
  attempt: number;
  /** The attempt is one made by itself, after a failure that nothing explained. */
  second: boolean;
  /** Failed: the status the core gave, undefined without an answer. */
  status?: number;
}

const idle: Load = { phase: 'idle', attempt: 0, second: false };

/** All by the file's address, which is another each time the set is shown. */
export class Loads {
  #files = new SvelteMap<string, Load>();
  // What only the choosing of loads needs, so nothing renders by it.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  #running = new Map<string, { started: number; moved: number }>();
  #gaveUp = new Map<string, number>();
  #questions = new Map<string, AbortController>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  #wanted: string[] = [];
  #sounding: string | undefined;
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
    if (run) run.moved = performance.now();
  }

  /** What the page needs of it is here, whoever asked for it. */
  ready(src: string) {
    this.#running.delete(src);
    this.#set(src, { phase: 'loaded', second: false });
    this.#choose();
  }

  /** Its element failed. The browser doesn't say why (code is a MediaError's), so the core is asked. */
  async fail(src: string, code?: number) {
    const { phase } = this.get(src);
    if (phase === 'asking' || phase === 'failed') return;
    if (this.#sounding === src) this.#sounding = undefined;
    const now = performance.now();
    this.#running.set(src, { started: this.#running.get(src)?.started ?? now, moved: now });
    this.#set(src, { phase: 'asking' });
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
    if (loadsAgain(status, code, second)) {
      const again = performance.now();
      this.#running.set(src, { started: again, moved: again });
      this.#set(src, { phase: 'loading', attempt: attempt + 1, second: true });
    } else {
      this.#running.delete(src);
      this.#set(src, { phase: 'failed', status });
    }
    this.#choose();
  }

  /** It was read, but has nothing this browser can show. */
  undecodable(src: string) {
    this.#running.delete(src);
    this.#set(src, { phase: 'failed', status: 200 });
    this.#choose();
  }

  /** Loads a file that failed afresh, in its turn. */
  retry(src: string) {
    this.#afresh(src);
    this.#choose();
  }

  /**
   * Loads what failed afresh, and what is being asked about, whose answer may be of a time when
   * the core was away; with all, also what loads now, whose request may never end.
   */
  restart(all: boolean) {
    for (const [src, { phase }] of [...this.#files]) {
      if (phase === 'failed' || phase === 'asking') this.#afresh(src);
      else if (all && phase === 'loading' && src !== this.#sounding) this.#afresh(src);
    }
    this.#choose();
  }

  /** A loaded file whose element isn't kept: it loads again when it is wanted. */
  forget(src: string) {
    if (this.get(src).phase === 'loaded') this.#set(src, { phase: 'idle' });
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

  #afresh(src: string) {
    this.#drop(src, { ...idle, attempt: this.get(src).attempt + 1 });
  }

  // Ends what is under way for it, leaving it as left, or unknown.
  #drop(src: string, left?: Load) {
    this.#questions.get(src)?.abort();
    this.#questions.delete(src);
    this.#running.delete(src);
    this.#gaveUp.delete(src);
    if (left) this.#files.set(src, left);
    else this.#files.delete(src);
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
    for (const src of [...this.#gaveUp.keys()]) if (!wanted.includes(src)) this.#gaveUp.delete(src);

    const sounding = this.#sounding;
    const running: Running[] = [...this.#running].map(([src, run]) => ({
      src,
      ...run,
      fixed: src === sounding || this.get(src).phase === 'asking',
    }));
    const waits = wanted.filter((src) => this.get(src).phase === 'idle' && src !== sounding);
    const waiting: Waiting[] = [
      ...waits.filter((src) => !this.#gaveUp.has(src)).map((src) => ({ src })),
      ...[...this.#gaveUp]
        .filter(([src]) => waits.includes(src))
        .map(([src, gaveUp]) => ({ src, gaveUp })),
    ];
    const now = performance.now();
    const sounds = sounding && !this.#running.has(sounding) ? 1 : 0;
    const { start, stop, giveUp } = nextLoads(running, waiting, now, sounds);
    for (const src of stop) {
      this.#running.delete(src);
      this.#set(src, { phase: 'idle' });
    }
    for (const src of giveUp) {
      this.#afresh(src);
      this.#gaveUp.set(src, now);
    }
    for (const src of start) {
      this.#gaveUp.delete(src);
      this.#running.set(src, { started: now, moved: now });
      this.#set(src, { phase: 'loading' });
    }

    const left: Waiting[] = [
      ...waiting.filter(({ src }) => !start.includes(src)),
      ...[...stop, ...giveUp].map((src) => ({ src, gaveUp: this.#gaveUp.get(src) })),
    ];
    const next = nextLook(
      [...this.#running].map(([src, run]) => ({ src, ...run })),
      left,
      now,
    );
    if (next !== undefined) this.#timer = setTimeout(() => this.#choose(), next - now + 1);
  }
}
