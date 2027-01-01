import type { Page } from '@playwright/test';

/**
 * Waits until a request's answers have been where they are for as long as it takes for a press to
 * count, as it would take a person: they move up as the notice of connecting goes.
 */
export async function settled(page: Page) {
  await page.evaluate(async () => {
    let was = '';
    let since = performance.now();
    while (performance.now() - since < 450) {
      await new Promise(requestAnimationFrame);
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-answers] button')];
      const now = buttons.map((b) => [
        b.disabled,
        ...Object.values(b.getBoundingClientRect().toJSON()),
      ]);
      const ready = buttons.length > 0 && !buttons.some((b) => b.disabled);
      if (!ready || now.join() !== was) since = performance.now();
      was = now.join();
    }
  });
}
