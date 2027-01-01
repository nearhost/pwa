import { expect, test } from './test.js';
import { fakeApi } from './fake-api.js';
import { canvas, requests } from './fixtures.js';
import { schemes, sizes } from './sizes.js';

// "Waiting for you" is a page of its own: what waits, or the empty state, with the section marked
// current in the sidebar (wide) or the section tabs (narrow).
for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const landscape = size.viewport.width >= 1024;
      const sections = (page: import('@playwright/test').Page) =>
        landscape
          ? page.getByRole('navigation', { name: 'Nearhost' })
          : page.getByRole('navigation', { name: 'Sections' });

      test('with nothing waiting it says so, and its section is current', async ({ page }) => {
        await fakeApi(page, { state: canvas });
        await page.goto('/waiting');
        const main = page.locator('main');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText('Waiting for you');
        await expect(main.getByRole('heading', { level: 2 })).toHaveText(
          'Nothing is waiting for you.',
        );
        await expect(main).toContainText(
          "When an agent asks to show a document or other files, open a port or add a project, or a project's settings change, it appears here.",
        );
        await expect(sections(page).getByRole('link', { name: /Waiting/ })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(sections(page).getByRole('link', { name: 'Overview' })).not.toHaveAttribute(
          'aria-current',
          'page',
        );
      });

      test('with a request waiting it lists it, linking to the answer', async ({ page }) => {
        await fakeApi(page, { state: { ...canvas, approvals: [requests.proposal('a1')] } });
        await page.goto('/waiting');
        const main = page.locator('main');
        await expect(main.getByRole('heading', { level: 1 })).toHaveText('Waiting for you');
        await expect(
          main.getByRole('link', { name: /An agent wants to add billing/ }),
        ).toHaveAttribute('href', '/approve/a1');
        await expect(main).not.toContainText('Nothing is waiting for you.');
        await expect(sections(page).getByRole('link', { name: /Waiting/ })).toContainText('1');
      });

      test('a request to show media is listed with what it shows and from where', async ({
        page,
      }) => {
        await fakeApi(page, { state: { ...canvas, approvals: [requests.media('m1')] } });
        await page.goto('/waiting');
        const item = page
          .locator('main')
          .getByRole('link', { name: /Claude Code on leto wants to show Homepage hero options/ });
        await expect(item).toHaveAttribute('href', '/approve/m1');
        await expect(item).toContainText('6 files from /Users/ecs/Code/storefront/public.');
      });

      test('the section link reaches it from the overview', async ({ page }) => {
        await fakeApi(page, { state: canvas });
        await page.goto('/');
        await sections(page)
          .getByRole('link', { name: /Waiting/ })
          .click();
        await expect(page).toHaveURL(/\/waiting$/);
        await expect(page.locator('main').getByRole('heading', { level: 1 })).toHaveText(
          'Waiting for you',
        );
      });
    });
  }
}
