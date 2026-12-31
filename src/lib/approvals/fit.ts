// Whether what the answers do can stay in view beside them as a long list scrolls: only when the
// header, both notes, the tallest answer and the bars all fit in the window. It is measured, as
// the names, the text size and an installed app's insets all change it.
import { tick } from 'svelte';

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
  // Show, Decline and, when it is offered, Always allow, which has a note of its own.
  const names = ['show', 'decline', 'always'];
  const clear = buttons.map((button, i) => {
    const extra = stick ? noteHeights : lead(notes[i === 2 ? 1 : 0], button);
    return `--clear-top-${names[i]}: ${above + edge + extra}px; `;
  });
  return { stick, clear: `${clear.join('')}--clear-bottom: ${below + edge}px` };
}

/**
 * Tells onfit how the notes and answers in decide fit, now and whenever the window, the text's size
 * or the words change it, until the returned function is called. An answer that has the focus when
 * the layout changes is scrolled back into view.
 */
export function followFit(decide: HTMLElement, onfit: (fit: Fit) => void): () => void {
  let stuck = false;
  const update = () => {
    const fit = measure(decide, stuck);
    const moved = fit.stick !== stuck;
    stuck = fit.stick;
    onfit(fit);
    return moved;
  };
  update();
  const follow = () => {
    if (update()) void keepInView();
  };
  // Once the notes have moved, and what to keep clear of is measured where they are now.
  async function keepInView() {
    await tick();
    update();
    await tick();
    const focused = document.activeElement;
    if (focused?.matches('button') && decide.contains(focused)) {
      focused.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }
  // Its notes and answers change its own size; the header and the sections change with the text.
  const sizes = new ResizeObserver(follow);
  for (const el of [
    decide,
    ...decide.querySelectorAll('[data-answers] button'),
    ...document.querySelectorAll('[data-shell] > :is([data-shell-band], header, nav)'),
  ]) {
    sizes.observe(el);
  }
  window.addEventListener('resize', follow);
  return () => {
    sizes.disconnect();
    window.removeEventListener('resize', follow);
  };
}
