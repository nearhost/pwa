// Whether what the answers do can stay in view beside them as a long list scrolls: only when the
// header, both notes, the tallest answer and the bars all fit in the window. It is measured, as
// the names, the text size and an installed app's insets all change it.

/** How the notes and the answers are laid out. */
export interface Fit {
  /** The notes stick under the header; otherwise each is above its answer and scrolls with it. */
  stick: boolean;
  /** What an answer that takes the focus is kept clear of, as custom properties. */
  clear: string;
}

// Notes that don't stick are drawn tighter, and a page that no longer scrolls is wider. Room to
// spare before they stick again keeps either from bringing back the layout that caused it.
const spare = 96;

// Between an answer that takes the focus and the bars, for its outline.
const edge = 4;

function measure(decide: HTMLElement, stuck: boolean): Fit {
  const shell = document.querySelector('[data-shell]');
  const heightOf = (within: Element | null, selector: string) =>
    within?.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
  const above = heightOf(shell, '[data-shell-band]') + heightOf(shell, ':scope > header');
  const inset = shell ? parseFloat(getComputedStyle(shell).paddingBottom) || 0 : 0;
  const below = Math.max(heightOf(shell, ':scope > nav'), inset);
  const room = document.documentElement.clientHeight - above - below;

  const buttons = [...decide.querySelectorAll<HTMLElement>('[data-answers] button')];
  const notes = [...decide.querySelectorAll<HTMLElement>('[data-note]')];
  const gap = parseFloat(getComputedStyle(decide).rowGap) || 0;
  const noteHeights = notes.reduce((sum, n) => sum + n.offsetHeight + gap, 0);
  const need = noteHeights + Math.max(0, ...buttons.map((b) => b.offsetHeight));
  const stick = need + (stuck ? 0 : spare) <= room;

  // From a note's top to its answer's: what comes into view with the answer, when both fit.
  const lead = (note: HTMLElement | undefined, button: HTMLElement | undefined) => {
    if (!note || !button) return 0;
    const from = button.getBoundingClientRect().top - note.getBoundingClientRect().top;
    return from > 0 && from + button.offsetHeight + 2 * edge <= room ? from : 0;
  };
  const always = decide.querySelector<HTMLElement>('button.always') ?? undefined;
  const top = (extra: number) => `${above + edge + extra}px`;
  const clear = [
    `--clear-top: ${top(stick ? noteHeights : lead(notes[0], buttons[0]))}`,
    `--clear-top-always: ${top(stick ? noteHeights : lead(notes[1], always))}`,
    `--clear-bottom: ${below + edge}px`,
  ].join('; ');
  return { stick, clear };
}

/**
 * Tells onfit how the notes and answers in decide fit, now and whenever the window, the text's size
 * or the words change it, until the returned function is called.
 */
export function followFit(decide: HTMLElement, onfit: (fit: Fit) => void): () => void {
  let stuck = false;
  const update = () => {
    const fit = measure(decide, stuck);
    stuck = fit.stick;
    onfit(fit);
  };
  update();
  // Its notes and answers change its own size; the header and the sections change with the text.
  const sizes = new ResizeObserver(update);
  for (const el of [
    decide,
    ...decide.querySelectorAll('[data-answers] button'),
    ...document.querySelectorAll('[data-shell] > :is([data-shell-band], header, nav)'),
  ]) {
    sizes.observe(el);
  }
  window.addEventListener('resize', update);
  return () => {
    sizes.disconnect();
    window.removeEventListener('resize', update);
  };
}
