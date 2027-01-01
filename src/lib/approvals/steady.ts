// A press on an answer counts only when the answers were where they are for a while before it began.
// What is above them comes and goes, some of it at a moment an agent chooses, and would otherwise
// put another answer under a finger that is on its way.

// How long the answers have to have been in place, in ms: about what it takes to see them move.
const settling = 400;

export const movedText = 'The answers had just moved, so nothing was sent. Press again.';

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

/**
 * For the element with a request's answers: drops a press by pointer or finger that began before
 * they had settled, and tells onmoved. Keyboard presses go through, as the focus stays on its
 * answer. Nothing holds up the first press, where nothing has moved.
 */
export const steady = (onmoved: () => void) => (answers: HTMLElement) => {
  let was = placeOf(answers);
  let movedAt = -Infinity;
  let pressedAt: number | undefined;

  function look() {
    const now = placeOf(answers);
    if (hasMoved(was, now)) movedAt = performance.now();
    was = now;
  }
  // No event tells of every move, so each frame is looked at, while there is an answer to give.
  let frame = requestAnimationFrame(function next() {
    look();
    frame = requestAnimationFrame(next);
  });

  function pressed() {
    // Before the look: a move that isn't on the screen yet is one after the press.
    pressedAt = performance.now();
    look();
  }
  function clicked(e: MouseEvent) {
    const at = pressedAt ?? performance.now();
    pressedAt = undefined;
    look();
    // A keyboard's click counts no presses, and a link (to review a proposal) answers nothing.
    if (e.detail === 0 || (e.target as Element).closest('a')) return;
    if (at - movedAt >= settling) return;
    e.preventDefault();
    e.stopPropagation();
    onmoved();
  }
  answers.addEventListener('pointerdown', pressed, { capture: true });
  answers.addEventListener('click', clicked, { capture: true });
  return () => {
    cancelAnimationFrame(frame);
    answers.removeEventListener('pointerdown', pressed, { capture: true });
    answers.removeEventListener('click', clicked, { capture: true });
  };
};
