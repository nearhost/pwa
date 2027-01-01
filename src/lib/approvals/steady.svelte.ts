// A press on an answer counts only when what it answers, and where, were on the screen for a while
// before it began. What is above the answers comes and goes, and a project's file is replaced, some
// of it at a moment an agent chooses: a press on its way would otherwise land on another answer, or
// approve what nobody has read.

// How long they have to have been there, in ms: about what it takes to see them change.
const settling = 400;

// How long what was said is gone before it is said again, so that a screen reader reads it again.
const pause = 100;

// How long it stays, as it lies over the page: time to read it twice.
const stays = 10_000;

const movedText = 'The answers had just moved, so nothing was sent. Press again.';

interface Place {
  /** Where the answers are on the page, in px. */
  top: number;
  left: number;
  /** Where each is within them, and its size. */
  inner: string;
  scrollX: number;
  scrollY: number;
  /** How far down the page can be scrolled. */
  furthest: number;
}

// By offsets, which leave out how things are drawn: the card comes with a small movement, and an
// answer that is pressed is drawn a little smaller.
function placeOf(answers: HTMLElement): Place {
  let [top, left] = [0, 0];
  for (let el: Element | null = answers; el instanceof HTMLElement; el = el.offsetParent) {
    top += el.offsetTop;
    left += el.offsetLeft;
  }
  const inner = [...answers.querySelectorAll<HTMLElement>('button, a')].map((b) => [
    b.offsetTop - answers.offsetTop,
    b.offsetLeft - answers.offsetLeft,
    b.offsetWidth,
    b.offsetHeight,
  ]);
  const { scrollHeight, clientHeight } = document.documentElement;
  const furthest = scrollHeight - clientHeight;
  return { top, left, inner: inner.join(), scrollX, scrollY, furthest };
}

/** Whether the answers went from one place on the screen to another other than by scrolling. */
function hasMoved(was: Place, now: Place): boolean {
  if (now.inner !== was.inner || Math.abs(now.left - was.left - (now.scrollX - was.scrollX)) > 1)
    return true;
  const down = now.top - was.top;
  const scrolled = now.scrollY - was.scrollY;
  // What a browser scrolls by itself to keep them where they are is no move.
  if (Math.abs(down - scrolled) <= 1) return false;
  // The page became too short for where it was scrolled to, so the browser scrolled it.
  if (now.furthest < was.furthest && was.scrollY > now.furthest + 1) return true;
  // Scrolled by the person: the answers stay put on the page, or at the window's edge, or reach it.
  return down < Math.min(0, scrolled) || down > Math.max(0, scrolled);
}

/** What a request says of a press that came too soon after what it asks changed. */
export interface Words {
  changed: string;
  /** Given, what is asked must also have been up for a while the first time. */
  came?: string;
}

/**
 * Guards one request's answers. A press by pointer or finger that began before the answers had
 * settled where they are is dropped; so is any press, by keyboard too, that began before what is
 * asked had been drawn that long. One that is dropped says why in text.
 */
export class Steady {
  /** Why the last press was dropped. */
  text = $state('');
  /** The edge of the window the answers were further from then. */
  at: 'top' | 'bottom' = $state('top');
  /** What is asked, by a key of its own, as the screen has it: an answer is for this. */
  key: string | undefined;

  private changedAt = -Infinity;
  private why = '';
  private showedBefore = false;
  private frame = 0;
  private movedAt = -Infinity;
  private mounted = false;
  private saying: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly words: Words) {}

  /** Says what the screen has now, undefined for nothing: to call once the page is updated. */
  shows(key: string | undefined) {
    if (key === this.key) return;
    this.key = key;
    if (key === undefined) return;
    const why = this.showedBefore ? this.words.changed : this.words.came;
    this.showedBefore = true;
    if (!why) return;
    this.why = why;
    // No press counts until it is drawn.
    this.changedAt = Infinity;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => (this.changedAt = performance.now()));
  }

  /** Forgets what was said of a press. */
  clear() {
    clearTimeout(this.saying);
    this.text = '';
  }

  private say(text: string, answers: HTMLElement) {
    this.clear();
    const { top, bottom } = answers.getBoundingClientRect();
    this.at = top + bottom > window.innerHeight ? 'top' : 'bottom';
    this.saying = setTimeout(() => {
      this.text = text;
      this.saying = setTimeout(() => this.clear(), stays);
    }, pause);
  }

  /** For the element with the answers. */
  attach = (answers: HTMLElement) => {
    // Nothing holds up the first press, where nothing has moved. Answers that went and are back may
    // be somewhere else.
    if (this.mounted) this.movedAt = performance.now();
    this.mounted = true;
    let was = placeOf(answers);
    let pointerAt: number | undefined;
    let pointer: number | undefined;
    let keyAt: number | undefined;
    let toldOf: number | undefined;
    let forget: ReturnType<typeof setTimeout> | undefined;

    const look = () => {
      const now = placeOf(answers);
      if (hasMoved(was, now)) this.movedAt = performance.now();
      was = now;
    };
    // No event tells of every move, so each frame is looked at, while there is an answer to give.
    const next = () => {
      look();
      frame = requestAnimationFrame(next);
    };
    let frame = requestAnimationFrame(next);

    const pointed = (e: PointerEvent) => {
      clearTimeout(forget);
      // Before the look: a move that isn't on the screen yet is one after the press.
      pointerAt = performance.now();
      pointer = e.pointerId;
      look();
    };
    // A press that became a scroll, or ended elsewhere, is over: a later click isn't its. A browser
    // may take a moment to give the click of one that wasn't.
    const unpointed = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      clearTimeout(forget);
      if (e.type === 'pointercancel') pointerAt = undefined;
      else forget = setTimeout(() => (pointerAt = undefined), settling);
    };
    const presses = (e: KeyboardEvent) => e.key === 'Enter' || e.key === ' ';
    const keyed = (e: KeyboardEvent) => {
      if (!e.repeat && presses(e)) keyAt = performance.now();
    };
    // The click that Space makes comes right after the key goes up.
    const unkeyed = (e: KeyboardEvent) => {
      if (presses(e)) setTimeout(() => (keyAt = undefined));
    };
    const clicked = (e: MouseEvent) => {
      // A keyboard's click counts no presses.
      const byKeys = e.detail === 0;
      const at = (byKeys ? keyAt : pointerAt) ?? performance.now();
      pointerAt = undefined;
      look();
      // A link, to review a proposal, answers nothing.
      if ((e.target as Element).closest('a')) return;
      const changed = at - this.changedAt < settling;
      // The focus stays on its answer wherever that goes, so the keyboard's are for what they say.
      const moved = !byKeys && at - this.movedAt < settling;
      if (!changed && !moved) return;
      e.preventDefault();
      e.stopPropagation();
      // A key held down clicks again and again: once is enough.
      if (byKeys && keyAt !== undefined && keyAt === toldOf) return;
      toldOf = keyAt;
      this.say(changed ? this.why : movedText, answers);
    };
    answers.addEventListener('pointerdown', pointed, { capture: true });
    window.addEventListener('pointerup', unpointed, { capture: true });
    window.addEventListener('pointercancel', unpointed, { capture: true });
    answers.addEventListener('keydown', keyed, { capture: true });
    window.addEventListener('keyup', unkeyed, { capture: true });
    answers.addEventListener('click', clicked, { capture: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(forget);
      answers.removeEventListener('pointerdown', pointed, { capture: true });
      window.removeEventListener('pointerup', unpointed, { capture: true });
      window.removeEventListener('pointercancel', unpointed, { capture: true });
      answers.removeEventListener('keydown', keyed, { capture: true });
      window.removeEventListener('keyup', unkeyed, { capture: true });
      answers.removeEventListener('click', clicked, { capture: true });
    };
  };
}
