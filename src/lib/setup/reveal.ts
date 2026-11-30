// Showing a form's problem after a failed save: on a phone the primary action is in the bottom bar
// and the problem may be far above it, off the screen.
import { tick } from 'svelte';

/**
 * Once the problem is on the page, scrolls the first element matching selector to the middle of
 * the screen and focuses it (an element that can't take focus is given tabindex -1 first).
 */
export async function reveal(selector: string) {
  await tick();
  const shown = document.querySelector<HTMLElement>(selector);
  if (!shown) return;
  if (shown.tabIndex < 0 && !shown.hasAttribute('tabindex')) shown.setAttribute('tabindex', '-1');
  shown.scrollIntoView({ block: 'center' });
  shown.focus({ preventScroll: true });
}
