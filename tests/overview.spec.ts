import { expect, test } from '@playwright/test';
import { envelope, fakeApi } from './fake-api.js';
import { canvas, project, requests } from './fixtures.js';
import { schemes, sizes } from './sizes.js';

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const landscape = size.viewport.width >= 1024;

      test('lists the projects grouped by machine, this machine first', async ({ page }) => {
        await fakeApi(page, { state: canvas });
        await page.goto('/');
        const main = page.locator('main');
        await expect(main.getByRole('heading', { level: 2 })).toHaveText(['leto', 'build-box']);
        const leto = main.getByRole('region', { name: 'leto' });
        await expect(leto.getByRole('heading', { level: 3 })).toHaveText([
          'admin',
          'docs-site',
          'storefront',
        ]);
        await expect(leto).toContainText('this machine, 2 running');
        const box = main.getByRole('region', { name: 'build-box' });
        await expect(box.getByRole('heading', { level: 3 })).toHaveText(['api', 'worker']);
        await expect(box).toContainText('waiting for port 9000 to answer');

        // Open in browser goes to the network address, in a new tab.
        const open = main.getByRole('link', { name: 'Open storefront in the browser' });
        await expect(open).toHaveAttribute('href', 'https://storefront.lab.example.dev');
        await expect(open).toHaveAttribute('target', '_blank');

        // Search filters by name.
        await main.getByRole('searchbox', { name: 'Filter projects' }).fill('OR');
        await expect(main.getByRole('heading', { level: 3 })).toHaveText(['storefront', 'worker']);
        await main.getByRole('searchbox', { name: 'Filter projects' }).fill('nothing');
        await expect(main).toContainText('No project matches');
      });

      test('a server with no projects is a group, and Connect connects it', async ({ page }) => {
        const athena = { health: {} as never, status: 'disconnected' as const, message: '' };
        const api = await fakeApi(page, { state: { servers: { athena } } });
        let answer!: () => void;
        api.on(
          'POST /api/v1/servers/athena/connect',
          () => new Promise((resolve) => (answer = () => resolve({ status: 204 }))),
        );
        await page.goto('/');
        const main = page.locator('main');
        const group = main.getByRole('region', { name: 'athena' });
        await expect(group).toContainText('No projects yet.');
        await expect(group).toContainText('disconnected');
        await expect(group.getByRole('link', { name: 'Add project' })).toHaveAttribute(
          'href',
          '/add/project?server=athena',
        );
        await expect(main).not.toContainText('Nothing is served');

        const connect = group.getByRole('button', { name: 'Connect' });
        await connect.click();
        await expect(group.getByRole('button', { name: 'Connect' })).toBeDisabled();
        expect(
          api.requests.filter((r) => r.path === '/api/v1/servers/athena/connect'),
        ).toHaveLength(1);
        answer();
        api.state.servers!.athena = { ...athena, status: 'connected' };
        await api.send(envelope(api.state.seq + 1, { kind: 'config' }));
        await expect(group.getByRole('button', { name: /connect/i })).toHaveCount(0);
        await expect(group).toContainText('No projects yet.');
      });

      test('a server in error shows its message and Reconnect, and a failed ask says why', async ({
        page,
      }) => {
        const athena = {
          health: {} as never,
          status: 'auth failed' as const,
          message: 'ssh: permission denied',
        };
        const api = await fakeApi(page, { state: { servers: { athena } } });
        api.on('POST /api/v1/servers/athena/reconnect', () => ({
          status: 409,
          body: { error: 'x', title: 'athena is disconnected on purpose', status: 409 },
        }));
        await page.goto('/');
        const group = page.locator('main').getByRole('region', { name: 'athena' });
        await expect(group).toContainText('ssh: permission denied');
        await group.getByRole('button', { name: 'Reconnect' }).click();
        await expect(group.getByRole('alert')).toHaveText('athena is disconnected on purpose');
        await expect(group.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
        expect(api.requests.some((r) => r.path === '/api/v1/servers/athena/reconnect')).toBe(true);
      });

      test('a server waiting to retry, with a message, can be reconnected now', async ({
        page,
      }) => {
        const athena = {
          health: {} as never,
          status: 'reconnecting' as const,
          message: 'ssh: connect to host athena port 22: Connection refused',
        };
        const api = await fakeApi(page, { state: { servers: { athena } } });
        await page.goto('/');
        const group = page.locator('main').getByRole('region', { name: 'athena' });
        await group.getByRole('button', { name: 'Reconnect' }).click();
        await expect
          .poll(() => api.requests.some((r) => r.path === '/api/v1/servers/athena/reconnect'))
          .toBe(true);
      });

      test('a connected server says what its agents cannot do, and its mark shows the connection', async ({
        page,
      }) => {
        const title = 'hera refused the agents setup';
        const hera = {
          health: {
            AgentReport: { code: 'agents.refused', level: 'error', title },
          } as never,
          status: 'connected' as const,
          message: '',
        };
        const athena = { health: {} as never, status: 'disconnected' as const, message: '' };
        await fakeApi(page, { state: { servers: { hera, athena } } });
        await page.goto('/');
        const main = page.locator('main');
        const group = main.getByRole('region', { name: 'hera' });
        await expect(group).toContainText(title);
        await expect(group).toContainText('over SSH');
        await expect(group.getByRole('button')).toHaveCount(0);
        await expect(main.locator('[data-link="up"]').filter({ hasText: 'hera' })).toHaveCount(1);
        await expect(main.locator('[data-link="down"]').filter({ hasText: 'athena' })).toHaveCount(
          1,
        );
        await expect(main.getByRole('region', { name: 'athena' })).toContainText(
          'over SSH, disconnected',
        );
      });

      test('a server reconnecting with no message has no button', async ({ page }) => {
        const athena = { health: {} as never, status: 'reconnecting' as const, message: '' };
        await fakeApi(page, { state: { servers: { athena } } });
        await page.goto('/');
        const group = page.locator('main').getByRole('region', { name: 'athena' });
        await expect(group).toContainText('reconnecting');
        await expect(group.getByRole('button')).toHaveCount(0);
      });

      test('when Reconnect goes while it has focus, focus moves to the group heading', async ({
        page,
      }) => {
        const athena = {
          health: {} as never,
          status: 'auth failed' as const,
          message: 'ssh: permission denied',
        };
        const api = await fakeApi(page, { state: { servers: { athena } } });
        await page.goto('/');
        const group = page.locator('main').getByRole('region', { name: 'athena' });
        const button = group.getByRole('button', { name: 'Reconnect' });
        // Disabled until the app is live, when it can't take the focus.
        await expect(button).toBeEnabled();
        await button.focus();
        api.state.servers!.athena = { ...athena, status: 'connecting', message: '' };
        await api.send(envelope(api.state.seq + 1, { kind: 'config' }));
        await expect(group.getByRole('button')).toHaveCount(0);
        await expect(group.getByRole('heading', { name: 'athena' })).toBeFocused();
      });

      test('a server that is connecting has neither Connect nor Reconnect', async ({ page }) => {
        const athena = { health: {} as never, status: 'connecting' as const, message: '' };
        await fakeApi(page, { state: { servers: { athena } } });
        await page.goto('/');
        const group = page.locator('main').getByRole('region', { name: 'athena' });
        await expect(group).toContainText('connecting');
        await expect(group.getByRole('button')).toHaveCount(0);
      });

      test('a connected server with projects has no Connect', async ({ page }) => {
        await fakeApi(page, { state: canvas });
        await page.goto('/');
        await expect(page.locator('main').getByRole('button', { name: /connect/i })).toHaveCount(0);
      });

      if (landscape) {
        test('the sidebar row of a server with no projects lands on its group', async ({
          page,
        }) => {
          const athena = { health: {} as never, status: 'disconnected' as const, message: '' };
          await fakeApi(page, { state: { servers: { athena } } });
          await page.goto('/waiting');
          await page
            .getByRole('link', { name: /athena/ })
            .first()
            .click();
          await expect(page).toHaveURL(/\/#machine-athena$/);
          await expect(
            page.locator('main').getByRole('region', { name: 'athena' }),
          ).toBeInViewport();
        });
      }

      test('the sections: waiting for you with its count, files, this machine', async ({
        page,
      }) => {
        await fakeApi(page, {
          state: {
            ...canvas,
            approvals: [requests.proposal('a1')],
          },
        });
        await page.goto('/');
        const nav = landscape
          ? page.getByRole('navigation', { name: 'Nearhost' })
          : page.getByRole('navigation', { name: 'Sections' });
        await expect(nav).toBeVisible();
        const waiting = nav.getByRole('link', { name: /Waiting/ });
        await expect(waiting).toContainText('1');
        const files = nav.getByRole('link', { name: /Files/ });
        await expect(files).toHaveAttribute('href', '/files');
        await expect(files).not.toHaveAttribute('aria-current');
        await expect(nav.getByRole('link', { name: /machine/i })).toHaveAttribute(
          'href',
          '/machine',
        );
        await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute(
          'aria-current',
          'page',
        );
        // What waits is on the overview too, with a link to answer it.
        await expect(
          page.locator('main').getByRole('link', { name: /An agent wants to add billing/ }),
        ).toHaveAttribute('href', '/approve/a1');
        // Files is the current section on its own page and on everything below it.
        for (const path of ['/files', '/files/no/such/page']) {
          await page.goto(path);
          await expect(files).toHaveAttribute('aria-current', 'page');
          await expect(nav.locator('[aria-current]')).toHaveCount(1);
        }
      });

      test('start is disabled while it is asked, then the card follows the event', async ({
        page,
      }) => {
        const api = await fakeApi(page, { state: canvas });
        let answer: (() => void) | undefined;
        api.on(
          'POST /api/v1/projects/admin/start',
          () => new Promise((resolve) => (answer = () => resolve({ status: 204 }))),
        );
        await page.goto('/');
        await expect(page.locator('[data-connection]')).toHaveText('Live');
        const start = page.locator('main').getByRole('button', { name: 'Start admin' });
        await start.click();
        await expect(start).toBeDisabled();
        await expect.poll(() => answer !== undefined).toBe(true);
        answer!();
        await api.send(
          envelope(2, {
            event: {
              Time: '',
              Project: 'admin',
              Server: '',
              State: 'running',
              Message: 'state: running',
            },
          }),
        );
        const card = page.locator('main').getByRole('article', { name: 'admin' });
        await expect(card).toContainText('Running');
        await expect(card.getByRole('button', { name: 'Stop admin' })).toBeEnabled();
        expect(api.requests.filter((r) => r.method === 'POST').map((r) => r.path)).toEqual([
          '/api/v1/projects/admin/start',
        ]);
      });

      test('a start the core refuses says why, and the button comes back', async ({ page }) => {
        const api = await fakeApi(page, { state: canvas });
        api.on('POST /api/v1/projects/admin/start', () => ({
          status: 409,
          body: { error: 'x', title: 'admin is already starting', status: 409 },
        }));
        await page.goto('/');
        const card = page.locator('main').getByRole('article', { name: 'admin' });
        await card.getByRole('button', { name: 'Start admin' }).click();
        await expect(card.getByRole('alert')).toHaveText('admin is already starting');
        await expect(card.getByRole('button', { name: 'Start admin' })).toBeEnabled();
      });

      test('when the machine cannot be reached, actions are off and say why', async ({ page }) => {
        const api = await fakeApi(page, { state: canvas });
        await page.goto('/');
        const main = page.locator('main');
        await expect(main.getByRole('button', { name: 'Start admin' })).toBeEnabled();
        api.on('GET /api/v1/state', () => ({ status: 502, body: { title: 'Bad', status: 502 } }));
        await api.drop();
        await expect(main.getByRole('button', { name: 'Start admin' })).toBeDisabled();
        await expect(main.getByRole('button', { name: 'Stop storefront' })).toBeDisabled();
        await expect(main).toContainText(/Can't reach leto\. This is what it said at/);
        // The projects stay listed, as they were last seen.
        await expect(main.getByRole('heading', { level: 3, name: 'storefront' })).toBeVisible();
      });

      test('with nothing served, the empty state shows how to add a project', async ({ page }) => {
        await fakeApi(page, { state: { projects: {}, sites: {} } });
        await page.goto('/');
        const main = page.locator('main');
        await expect(main.getByRole('heading', { level: 2 })).toHaveText(
          'Nothing is served on leto yet',
        );
        await expect(main).toContainText('/nearhost add');
        await expect(main.getByRole('link', { name: 'Add project' })).toHaveAttribute(
          'href',
          '/add/project',
        );
        await expect(main.getByRole('link', { name: 'Add a server' })).toHaveAttribute(
          'href',
          '/add/server',
        );
        await expect(main.getByText(/coming soon/i)).toHaveCount(0);
      });

      test('a project changing state elsewhere shows on its card', async ({ page }) => {
        const api = await fakeApi(page, {
          state: { ...canvas, projects: { ...canvas.projects, admin: project('stopped') } },
        });
        await page.goto('/');
        await expect(page.locator('[data-connection]')).toHaveText('Live');
        await api.send(
          envelope(2, {
            event: {
              Time: '',
              Project: 'storefront',
              Server: '',
              State: 'error',
              Message: 'state: error: exited with status 1',
            },
          }),
        );
        const card = page.locator('main').getByRole('article', { name: 'storefront' });
        await expect(card).toContainText('Error');
        await expect(card).toContainText('exited with status 1');
      });
    });
  }
}

test.describe('on a phone', () => {
  for (const scheme of schemes) {
    test.describe(scheme, () => {
      test.use({ viewport: sizes[2].viewport, colorScheme: scheme });

      test("each row shows its project's state, to the eye and to assistive tech", async ({
        page,
      }) => {
        await fakeApi(page, {
          state: {
            ...canvas,
            projects: { ...canvas.projects, api: project('error', { Message: 'exited' }) },
          },
        });
        await page.goto('/');
        const expected = {
          storefront: ['Running', '--pwa-running'],
          admin: ['Stopped', '--nh-muted'],
          worker: ['Starting', '--pwa-starting'],
          api: ['Error', '--pwa-failed'],
        } as const;
        for (const [name, [label, token]] of Object.entries(expected)) {
          const card = page.locator('main').getByRole('article', { name });
          const dot = card.locator('[data-state-dot]').first();
          const box = (await dot.boundingBox())!;
          expect(box.width).toBe(8);
          expect(box.height).toBe(8);
          const colour = await dot.evaluate(
            (el, { token, hollow }) => {
              const style = getComputedStyle(el);
              const want = getComputedStyle(document.documentElement)
                .getPropertyValue(token)
                .trim();
              const probe = document.createElement('span');
              probe.style.color = want;
              document.body.append(probe);
              const resolved = getComputedStyle(probe).color;
              probe.remove();
              const shown = hollow ? style.borderTopColor : style.backgroundColor;
              return { shown, resolved };
            },
            { token, hollow: name === 'admin' },
          );
          expect(colour.shown).toBe(colour.resolved);
          // The state in words, for a screen reader: present, not hidden from it.
          const words = card.getByText(label, { exact: true });
          await expect(words).toBeVisible();
          expect(await words.evaluate((el) => !!el.closest('[aria-hidden="true"]'))).toBe(false);
        }
      });

      test("a running project's warning shows in the warning colour, with its icon and word", async ({
        page,
      }) => {
        const hosts = 'project "storefront"\'s hosts are not resolvable: run nearhost hosts update';
        await fakeApi(page, {
          state: {
            ...canvas,
            projects: {
              ...canvas.projects,
              storefront: project('running', {
                Message: hosts,
                Problem: { level: 'warning', title: hosts },
              }),
              'docs-site': project('running', {
                Message: 'serving on 4321',
                Problem: { level: 'info', title: 'serving on 4321' },
              }),
              api: project('running', { Message: 'note without a problem' }),
            },
          },
        });
        await page.goto('/');
        const main = page.locator('main');
        const colourOf = (el: Element, token: string) => {
          const want = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
          const probe = document.createElement('span');
          probe.style.color = want;
          document.body.append(probe);
          const resolved = getComputedStyle(probe).color;
          probe.remove();
          return { shown: getComputedStyle(el).color, resolved };
        };

        const warned = main.getByRole('article', { name: 'storefront' }).locator('.detail');
        await expect(warned).toContainText(hosts);
        await expect(warned.locator('.visually-hidden')).toHaveText(/Warning:/);
        await expect(warned.locator('svg')).toBeVisible();
        const tone = await warned.evaluate(colourOf, '--pwa-warn-body');
        expect(tone.shown).toBe(tone.resolved);
        // Still running: its pill says so.
        await expect(main.getByRole('article', { name: 'storefront' })).toContainText('Running');

        for (const name of ['docs-site', 'api']) {
          const plain = main.getByRole('article', { name }).locator('.detail');
          await expect(plain).not.toContainText('Warning');
          await expect(plain.locator('svg')).toHaveCount(0);
          const muted = await plain.evaluate(colourOf, '--nh-muted');
          expect(muted.shown).toBe(muted.resolved);
        }
      });
    });
  }
});

test.describe('open projects in the browser', () => {
  test.use({ viewport: sizes[0].viewport });

  test('Preview goes to the browser when the device says so, or the project does', async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('nearhost.alwaysBrowser.docs-site', '1'));
    await fakeApi(page, { state: canvas });
    await page.goto('/');
    const main = page.locator('main');
    await expect(main.getByRole('link', { name: 'Preview storefront' })).toHaveAttribute(
      'href',
      '/projects/storefront',
    );
    const docs = main.getByRole('link', { name: 'Preview docs-site' });
    await expect(docs).toHaveAttribute('href', 'https://docs-site.lab.example.dev');
    await expect(docs).toHaveAttribute('target', '_blank');

    await page.evaluate(() => localStorage.setItem('nearhost.openProjectsIn', 'browser'));
    await page.reload();
    await expect(main.getByRole('link', { name: 'Preview storefront' })).toHaveAttribute(
      'href',
      'https://storefront.lab.example.dev',
    );
  });

  test('on a core that does not serve the network, links go to the local address', async ({
    page,
  }) => {
    await fakeApi(page, { state: canvas, session: { networked: false } });
    await page.goto('/');
    await expect(
      page.locator('main').getByRole('link', { name: 'Open storefront in the browser' }),
    ).toHaveAttribute('href', 'https://storefront.test');
  });
});
