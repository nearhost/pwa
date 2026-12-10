// Adding a project from the app: the machine, the folder with suggestions, what the core finds
// there (the draft), the name and address checked as they are typed, what the folder's
// .nearhostrc asks for, and the save, through to the project's page.
import { expect, test, type Page } from './test.js';
import { envelope, fakeApi, type FakeApi, type SetupOptions } from './fake-api.js';
import { requests } from './fixtures.js';
import { schemes, sizes } from './sizes.js';
import type { Draft } from '../src/lib/api/types.js';
import type { Proposal } from '../src/lib/approvals/model.js';

const storefront: Partial<Draft> = {
  name: 'storefront',
  alias: 'storefront.test',
  preset: { name: 'laravel/sail', from: 'nearhost/presets' },
  routes: [
    { port: 80, role: 'web', label: 'web', hosts: [] },
    { port: 8025, role: 'web', label: 'mail', hosts: ['mail.storefront.test'] },
    { port: 5432, role: 'loopback', label: 'db', hosts: null },
    { port: 9000, role: 'ignore', hosts: null },
  ],
};

function setup(extra: Partial<SetupOptions> = {}): SetupOptions {
  return {
    folders: {
      local: {
        '/home/ecs': ['Code', 'Documents'],
        '/home/ecs/Code': ['storefront', 'storefront-legacy', 'blog'],
      },
      'build-box': { '/home/dev': ['api'] },
    },
    homes: { 'build-box': '/home/dev' },
    servers: [{ name: 'build-box', sshHost: 'build-box' }],
    hostKeys: { 'build-box': { known: 'yes' } },
    draft: (_server, path) => (path.endsWith('/storefront') ? storefront : {}),
    ...extra,
  };
}

/** The state's servers: build-box, connected. */
const withServer = {
  servers: { 'build-box': { health: {} as never, status: 'connected' as const, message: '' } },
};

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const found = (page: Page) => page.getByRole('region', { name: 'What Nearhost found' });

/** The primary action where it is at this width: in the header from 768px, else the bottom bar. */
function primary(page: Page, width = 1194) {
  const where = width >= 768 ? '[data-setup-header]' : '[data-setup-bottom]';
  return page.locator(where).getByRole('button');
}

const posts = (api: FakeApi, path: string) =>
  api.requests.filter((r) => r.method === 'POST' && r.path === `/api${path}`);

/** Types into the folder field once it is on (the connection is live), key by key. */
async function typeFolder(page: Page, typed: string) {
  await expect(field(page, 'Folder')).toBeEnabled();
  await field(page, 'Folder').pressSequentially(typed);
}

/** Types into the folder field and chooses a suggestion. */
async function chooseFolder(page: Page, typed: string, choice: string) {
  await typeFolder(page, typed);
  await page.getByRole('option', { name: choice, exact: true }).click();
}

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const width = size.viewport.width;

      test('adds a project on leto from a typed folder with a preset', async ({ page }) => {
        const api = await fakeApi(page, {
          state: { projects: {}, sites: {}, ...withServer },
          setup: setup(),
        });
        await page.goto('/');
        await page.locator('main a[href$="/add/project"]').click();
        await expect(page).toHaveURL(/\/add\/project$/);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a project');

        // The machine: this one first and chosen, then each server.
        const machines = page.getByRole('radiogroup', { name: 'Machine' });
        await expect(machines.getByRole('radio', { name: 'leto' })).toBeChecked();
        await expect(machines.getByRole('radio', { name: 'build-box' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Add a server' })).toHaveAttribute(
          'href',
          '/add/server?then=project',
        );

        const add = primary(page, width);
        await expect(add).toBeVisible();
        await expect(add).toBeDisabled();
        if (width < 768) {
          const bar = (await page.locator('[data-setup-bottom]').boundingBox())!;
          expect(bar.y + bar.height).toBeGreaterThan(size.viewport.height - 2);
        }
        await expect(found(page)).toContainText(
          'An agent can do this for you: /nearhost add fills in this form and asks you here before anything runs.',
        );

        // Typing suggests the folders in the folder typed, ~ being the home folder.
        await typeFolder(page, '~/Code/storef');
        const list = page.getByRole('listbox', { name: 'Folders on leto' });
        await expect(list.getByRole('option')).toHaveText([
          '~/Code/storefront',
          '~/Code/storefront-legacy',
        ]);
        const listings = api.requests.filter((r) => r.path.startsWith('/api/v1/setup/folders'));
        expect(listings.map((r) => r.path)).toEqual([
          '/api/v1/setup/folders?server=local',
          `/api/v1/setup/folders?server=local&path=${encodeURIComponent('/home/ecs/Code')}`,
        ]);
        await list.getByRole('option', { name: '~/Code/storefront', exact: true }).click();
        await expect(field(page, 'Folder')).toHaveValue('~/Code/storefront');

        // What the core found there.
        const aside = found(page);
        await expect(aside).toContainText('laravel/sail, from the preset');
        await expect(aside).toContainText('Found in ~/Code/storefront');
        await expect(aside.getByRole('list', { name: 'Routes' }).getByRole('listitem')).toHaveText([
          'storefront.test:80',
          'mail.storefront.test:8025',
          '5432, on leto only',
        ]);
        expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
          { server: 'local', path: '/home/ecs/Code/storefront' },
        ]);
        await expect(field(page, 'Name')).toHaveValue('storefront');
        await expect(field(page, 'Address')).toHaveValue('storefront');
        await expect(page.locator('#project-address-domain')).toHaveText('.test');

        await expect(add).toHaveText('Add storefront');
        await expect(add).toBeEnabled();
        await add.click();
        await expect(page).toHaveURL(/\/projects\/storefront$/);
        expect(posts(api, '/v1/projects').map((r) => r.body)).toEqual([
          {
            name: 'storefront',
            server: 'local',
            path: '/home/ecs/Code/storefront',
            alias: 'storefront.test',
            enabled: true,
            routes: storefront.routes,
            approve: [],
          },
        ]);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('storefront');
      });
    });
  }
}

test.describe('adding a project', () => {
  test.use({ viewport: sizes[0].viewport });

  test('adds a project on a server chosen by the link, and lists its folders there', async ({
    page,
  }) => {
    const api = await fakeApi(page, { state: withServer, setup: setup() });
    await page.goto('/add/project?server=build-box');
    const machines = page.getByRole('radiogroup', { name: 'Machine' });
    await expect(machines.getByRole('radio', { name: 'build-box' })).toBeChecked();
    await chooseFolder(page, '~/a', '~/api');
    await expect(found(page)).toContainText('No preset matched');
    await expect(field(page, 'Name')).toHaveValue('api');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/api$/);
    expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
      { server: 'build-box', path: '/home/dev/api' },
    ]);
    expect(posts(api, '/v1/projects')[0].body).toMatchObject({
      name: 'api',
      server: 'build-box',
      path: '/home/dev/api',
      alias: 'api.test',
    });
  });

  test('a server that is not connected can still be chosen, and says how it is', async ({
    page,
  }) => {
    await fakeApi(page, {
      state: {
        servers: {
          'build-box': { health: {} as never, status: 'reconnecting', message: '' },
        },
      },
      setup: setup(),
    });
    await page.goto('/add/project');
    const choice = page.getByRole('radio', { name: 'build-box, reconnecting' });
    await expect(choice).toBeEnabled();
    await choice.click();
    await expect(choice).toBeChecked();
  });

  test('a name that is taken says so under Name, and Add waits', async ({ page }) => {
    const api = await fakeApi(page, {
      setup: setup({
        projects: [{ name: 'shop', server: 'local', path: '/home/ecs/shop', alias: 'shop.test' }],
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await expect(primary(page)).toBeEnabled();
    await field(page, 'Name').fill('shop');
    // The address follows the name until it is typed in.
    await expect(field(page, 'Address')).toHaveValue('shop');
    const problem = page.locator('#project-name-problem');
    await expect(problem).toContainText('A project called shop already exists');
    await expect(field(page, 'Name')).toHaveAttribute('aria-invalid', 'true');
    await expect(primary(page)).toBeDisabled();
    await expect
      .poll(() => posts(api, '/v1/setup/names').at(-1)?.body)
      .toEqual({
        name: 'shop',
        alias: 'shop.test',
      });
    // An address typed in stays as it is.
    await field(page, 'Address').fill('my-shop');
    await field(page, 'Name').fill('shop2');
    await expect(field(page, 'Address')).toHaveValue('my-shop');
    await expect(problem).toBeHidden();
    await expect(primary(page)).toBeEnabled();
  });

  test('what the .nearhostrc asks for is shown, with a public address, and adding approves it', async ({
    page,
  }) => {
    const api = await fakeApi(page, {
      setup: setup({
        draft: (_server, path) =>
          path.endsWith('/storefront')
            ? {
                ...storefront,
                nearhostrc: { found: true },
                needsApproval: [
                  {
                    key: 'host:shop.example.com',
                    kind: 'host',
                    host: 'shop.example.com',
                    text: 'Serve shop.example.com, a real domain, on this machine.',
                    publicAddress: '203.0.113.7',
                  },
                ],
              }
            : {},
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    const asks = found(page).locator('[data-approvals]');
    await expect(asks).toContainText("The folder's .nearhostrc asks for");
    await expect(asks).toContainText('Serve shop.example.com, a real domain, on this machine.');
    await expect(asks).toContainText(
      'shop.example.com also has a public address, 203.0.113.7. Serving it here hides that site on leto.',
    );
    await expect(asks).toContainText('Adding storefront approves these.');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    expect(posts(api, '/v1/projects')[0].body).toMatchObject({
      approve: ['host:shop.example.com'],
    });
  });

  test('a .nearhostrc that changed before the save is shown again, and saved on the next tap', async ({
    page,
  }) => {
    let reads = 0;
    const item = (n: number) => ({
      key: `loopback:${n}`,
      kind: 'loopback' as const,
      port: n,
      text: `Forward port ${n} to this machine.`,
    });
    const api = await fakeApi(page, {
      setup: setup({
        // The form's read finds one item; by the save the file asks for another as well.
        draft: (_server, path) =>
          path.endsWith('/storefront')
            ? {
                ...storefront,
                needsApproval: reads++ === 0 ? [item(5432)] : [item(5432), item(6379)],
              }
            : {},
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    const asks = found(page).locator('[data-approvals]');
    await expect(asks).toContainText('Forward port 5432 to this machine.');
    await primary(page).click();
    await expect(asks).toContainText('The .nearhostrc changed. Check what it asks for now.');
    await expect(asks).toContainText('Forward port 6379 to this machine.');
    await expect(page).toHaveURL(/\/add\/project$/);
    // Nothing is sent again until the user taps.
    await page.waitForTimeout(300);
    expect(posts(api, '/v1/projects')).toHaveLength(1);
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    const saves = posts(api, '/v1/projects');
    expect(saves).toHaveLength(2);
    expect(saves[1].body).toMatchObject({ approve: ['loopback:5432', 'loopback:6379'] });
  });

  test('a save whose answer is lost but landed opens the project', async ({ page }) => {
    const api = await fakeApi(page, { setup: setup() });
    await page.route('**/api/v1/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      // The core saved it, then the connection dropped before the answer.
      api.setup.projects.push({
        name: 'storefront',
        server: 'local',
        path: '/home/ecs/Code/storefront',
        alias: 'storefront.test',
      });
      api.state.projects = { storefront: api.state.projects?.storefront ?? projectStatus() };
      api.state.sites = { storefront: { routes: [] } };
      api.state.seq++;
      return route.abort('connectionreset');
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    await expect(page.getByRole('alert')).toBeHidden();
  });

  test('a save whose answer is lost and did not land says so, and stays', async ({ page }) => {
    await fakeApi(page, { setup: setup() });
    await page.route('**/api/v1/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.abort('connectionreset');
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page.getByRole('alert')).toContainText('No answer came back');
    await expect(page).toHaveURL(/\/add\/project$/);
  });

  test('a folder outside the home folder is refused at the field', async ({ page }) => {
    const api = await fakeApi(page, { setup: setup() });
    await page.goto('/add/project');
    await typeFolder(page, '/etc/ng');
    const problem = page.locator('#project-folder-problem');
    await expect(problem).toContainText('That folder is outside your home folder');
    await expect(problem.locator('[data-problem]')).toHaveAttribute('data-field', 'path');
    await expect(field(page, 'Folder')).toHaveAttribute('aria-invalid', 'true');
    // Shown once: more typing in that folder neither asks again nor shows it twice.
    await field(page, 'Folder').pressSequentially('inx');
    await field(page, 'Folder').press('Enter');
    await expect(problem.locator('[data-problem]')).toHaveCount(1);
    const listings = api.requests.filter((r) => r.path.startsWith('/api/v1/setup/folders'));
    expect(listings).toHaveLength(1);
    expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
      { server: 'local', path: '/etc/nginx' },
    ]);
    await expect(primary(page)).toBeDisabled();
  });

  test('a warning on the save is shown on the project page', async ({ page }) => {
    const api = await fakeApi(page, { setup: setup() });
    await page.route('**/api/v1/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      api.state.projects = { storefront: projectStatus() };
      api.state.sites = { storefront: { routes: [] } };
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'storefront',
          server: 'local',
          path: '/home/ecs/Code/storefront',
          alias: 'storefront.test',
          enabled: true,
          routes: [],
          warnings: [
            {
              level: 'warning',
              code: 'setup.proposal-ended',
              title: "storefront was saved, but the agent's proposal was no longer waiting.",
            },
          ],
        }),
      });
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    await expect(page.locator('[data-warning="setup.proposal-ended"]')).toContainText(
      "storefront was saved, but the agent's proposal was no longer waiting.",
    );
  });

  test('a rate-limited add says when to try again, and Add waits', async ({ page }) => {
    await fakeApi(page, {
      setup: setup({
        overrides: {
          'POST /api/v1/projects': () => ({
            status: 429,
            headers: { 'Retry-After': '2' },
            body: {
              error: 'Too many requests',
              title: 'Too many requests from this device',
              status: 429,
              code: 'setup.rate-limited',
            },
          }),
        },
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page.getByRole('alert')).toContainText('Too many requests from this device');
    await expect(page.getByText(/Try again in 0:0\d\./)).toBeVisible();
    await expect(primary(page)).toBeDisabled();
    await expect(primary(page)).toBeEnabled({ timeout: 5000 });
  });

  test('adding waits for the connection, and says why', async ({ page }) => {
    const api = await fakeApi(page, { open: false, setup: setup() });
    await page.goto('/add/project');
    await expect(page.locator('#connection-reason')).toContainText('Connecting to leto.');
    await expect(field(page, 'Folder')).toBeDisabled();
    await expect(field(page, 'Folder')).toHaveAttribute('aria-describedby', 'connection-reason');
    await expect(primary(page)).toBeDisabled();
    await expect(primary(page)).toHaveAttribute('aria-describedby', 'connection-reason');
    expect(posts(api, '/v1/setup/detect')).toHaveLength(0);
    await api.open();
    await expect(field(page, 'Folder')).toBeEnabled();
    await expect(primary(page)).not.toHaveAttribute('aria-describedby', 'connection-reason');
  });

  test('a folder typed when the connection drops is looked at once it is back', async ({
    page,
  }) => {
    const api = await fakeApi(page, { setup: setup() });
    await page.goto('/add/project');
    await field(page, 'Folder').fill('~/Code/storefront');
    await api.drop();
    await expect(field(page, 'Folder')).toBeDisabled();
    expect(posts(api, '/v1/setup/detect')).toHaveLength(0);
    // The stream comes back on its own a second later.
    await expect(field(page, 'Folder')).toBeEnabled({ timeout: 10_000 });
    await expect
      .poll(() => posts(api, '/v1/setup/detect').map((r) => r.body))
      .toEqual([{ server: 'local', path: '/home/ecs/Code/storefront' }]);
    await expect(field(page, 'Name')).toHaveValue('storefront');
  });

  test('Cancel asks first once a folder is typed', async ({ page }) => {
    await fakeApi(page, { setup: setup() });
    await page.goto('/add/project');
    await field(page, 'Folder').fill('~/Code');
    await page.getByRole('link', { name: 'Cancel' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

function projectStatus() {
  return {
    State: 'running' as const,
    Message: '',
    Alias: '',
    WebLocalPort: 0,
    WebLocalPorts: null,
    Notice: '',
    Waiting: '',
  };
}

const routesOf = (api: FakeApi) =>
  (posts(api, '/v1/projects').at(-1)?.body as { routes: unknown }).routes;

const editor = (page: Page) => found(page).getByRole('group', { name: 'Edit routes' });

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`routes, ${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });

      test('edits a route’s hosts and role, and the save sends them', async ({ page }) => {
        const api = await fakeApi(page, {
          state: { projects: {}, sites: {}, ...withServer },
          setup: setup(),
        });
        await page.goto('/add/project');
        await chooseFolder(page, '~/Code/st', '~/Code/storefront');
        await found(page).getByRole('button', { name: 'Edit routes' }).click();
        // The list gives way to the editor, and Done brings it back.
        await expect(found(page).getByRole('list', { name: 'Routes' })).toBeHidden();
        const web = editor(page).getByRole('radiogroup', { name: 'Port 80', exact: true });
        await expect(web.getByRole('radio', { name: 'Web' })).toBeChecked();
        await expect(
          editor(page)
            .getByRole('radiogroup', { name: 'Port 5432', exact: true })
            .getByRole('radio', {
              name: 'On leto only',
            }),
        ).toBeChecked();

        await page.getByLabel('Add a host, port 80', { exact: true }).fill('blog.storefront.test');
        await page.getByLabel('Add a host, port 80', { exact: true }).press('Enter');
        await expect(page.getByLabel('Add a host, port 80', { exact: true })).toHaveValue('');
        await expect(
          editor(page).getByRole('list', { name: 'Hosts of port 80', exact: true }),
        ).toContainText('blog.storefront.test');
        // A route made other than web keeps its hosts aside, and has them back when made web.
        const mail = editor(page).getByRole('radiogroup', { name: 'Port 8025', exact: true });
        await mail.getByRole('radio', { name: 'Ignore' }).click();
        await expect(page.getByLabel('Add a host, port 8025', { exact: true })).toHaveCount(0);
        await mail.getByRole('radio', { name: 'Web' }).click();
        await expect(
          editor(page).getByRole('list', { name: 'Hosts of port 8025', exact: true }),
        ).toContainText('mail.storefront.test');
        await page.getByRole('button', { name: 'Remove mail.storefront.test' }).click();
        await editor(page).getByRole('button', { name: 'Done' }).click();
        await expect(
          found(page).getByRole('list', { name: 'Routes' }).getByRole('listitem'),
        ).toHaveText([
          // Port 80 has a host now, so the route left without one is the primary.
          'storefront.test:8025',
          'blog.storefront.test:80',
          '5432, on leto only',
        ]);

        await primary(page, size.viewport.width).click();
        await expect(page).toHaveURL(/\/projects\/storefront$/);
        expect(routesOf(api)).toEqual([
          { port: 8025, role: 'web', label: 'mail', hosts: [] },
          { port: 80, role: 'web', label: 'web', hosts: ['blog.storefront.test'] },
          { port: 5432, role: 'loopback', label: 'db', hosts: null },
          { port: 9000, role: 'ignore', hosts: null },
        ]);
      });
    });
  }
}

test.describe('routes, presets and the registry', () => {
  test.use({ viewport: sizes[0].viewport });

  test('a folder with no ports needs a web port before Add', async ({ page }) => {
    const api = await fakeApi(page, {
      setup: setup({ draft: (_s, path) => (path.endsWith('/blog') ? { routes: [] } : {}) }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/bl', '~/Code/blog');
    await expect(found(page)).toContainText('No ports found in ~/Code/blog.');
    await expect(primary(page)).toBeDisabled();
    const port = page.getByLabel('Port', { exact: true });
    for (const bad of ['0', '65536', '80a']) {
      await port.fill(bad);
      await expect(page.getByRole('alert')).toContainText('A port is a number from 1 to 65535.');
      await expect(primary(page)).toBeDisabled();
    }
    await port.fill('8080');
    await expect(primary(page)).toBeEnabled();
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/blog$/);
    expect(routesOf(api)).toEqual([{ port: 8080, role: 'web', label: 'web', hosts: [] }]);
  });

  test('answering the registry question looks at the folder again', async ({ page }) => {
    let trusted = false;
    const api = await fakeApi(page, {
      setup: setup({
        draft: (_s, path) =>
          path.endsWith('/storefront')
            ? trusted
              ? storefront
              : { registryQuestion: true, routes: [{ port: 3000, role: 'web', hosts: [] }] }
            : {},
        overrides: {
          'POST /api/v1/setup/registry': () => {
            trusted = true;
            return { body: { note: 'The registry was slow to answer.' } };
          },
        },
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    const card = page.getByRole('region', { name: 'Use presets from the Nearhost registry?' });
    await expect(card).toContainText(
      'They recognise frameworks and fill in the routes. Nearhost fetches them from GitHub.',
    );
    await expect(card.getByRole('button')).toHaveText(['Use them', 'Not now', "Don't ask again"]);
    await card.getByRole('button', { name: 'Use them' }).click();
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await expect(found(page)).toContainText('The registry was slow to answer.');
    await expect(card).toBeHidden();
    expect(posts(api, '/v1/setup/registry').map((r) => r.body)).toEqual([{ answer: 'trust' }]);
    expect(posts(api, '/v1/setup/detect')).toHaveLength(2);
  });

  test('enables a suggested preset, shows its notes, and looks again', async ({ page }) => {
    let enabled = false;
    const api = await fakeApi(page, {
      setup: setup({
        draft: (_s, path) =>
          path.endsWith('/storefront')
            ? enabled
              ? storefront
              : {
                  suggestedPresets: [
                    {
                      name: 'nearhost/presets/laravel-sail',
                      registry: 'nearhost/presets',
                      description: 'Laravel on Sail',
                    },
                    {
                      name: 'nearhost/presets/vite',
                      registry: 'nearhost/presets',
                      description: '',
                    },
                  ],
                }
            : {},
        overrides: {
          'POST /api/v1/setup/presets': () => {
            enabled = true;
            return { body: { notes: ['vite could not be fetched.'] } };
          },
        },
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    const card = page.getByRole('region', { name: 'Presets for this folder' });
    await expect(card).toContainText('nearhost/presets/laravel-sail');
    await expect(card).toContainText('nearhost/presets');
    await expect(card).toContainText('Laravel on Sail');
    await expect(card.getByRole('button', { name: 'Enable' })).toBeDisabled();
    await card.getByRole('checkbox').first().check();
    await card.getByRole('button', { name: 'Enable' }).click();
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await expect(found(page)).toContainText('vite could not be fetched.');
    expect(posts(api, '/v1/setup/presets').map((r) => r.body)).toEqual([
      { names: ['nearhost/presets/laravel-sail'] },
    ]);
  });

  test('advice and notes are shown, and a snippet can be copied', async ({ page }) => {
    // WebKit has no clipboard permissions to grant: record what is copied instead.
    await page.addInitScript(() => {
      (window as unknown as { copied: string[] }).copied = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { copied: string[] }).copied.push(text);
          },
        },
      });
    });
    await fakeApi(page, {
      setup: setup({
        draft: (_s, path) =>
          path.endsWith('/storefront')
            ? {
                ...storefront,
                notes: ['A Compose file was left unread.'],
                advice: [
                  {
                    code: 'a',
                    message: 'Bind the dev server to 0.0.0.0.',
                    snippet: 'HOST=0.0.0.0',
                  },
                  { code: 'b', message: 'Nothing to copy here.' },
                ],
              }
            : {},
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await expect(found(page)).toContainText('A Compose file was left unread.');
    const advice = page.getByRole('region', { name: 'Advice' });
    await expect(advice).toContainText('Bind the dev server to 0.0.0.0.');
    await expect(advice.getByRole('button', { name: 'Copy' })).toHaveCount(1);
    await advice.getByRole('button', { name: 'Copy' }).click();
    await expect(advice.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([
      'HOST=0.0.0.0',
    ]);
    // Nothing was applied: Add is still how the project is saved.
    await expect(primary(page)).toBeEnabled();
  });

  test('a host clash is shown at the editor, and the edits stay', async ({ page }) => {
    const api = await fakeApi(page, {
      setup: setup({
        overrides: {
          'POST /api/v1/projects': () => ({
            status: 409,
            body: {
              error: 'Host clash',
              title: 'mail.storefront.test is served by another project',
              status: 409,
              code: 'setup.host-clash',
            },
          }),
        },
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    await page.getByLabel('Add a host, port 80', { exact: true }).fill('x.storefront.test');
    await page.getByLabel('Add a host, port 80', { exact: true }).press('Enter');
    await primary(page).click();
    await expect(found(page).locator('[data-field="routes"]')).toContainText(
      'mail.storefront.test is served by another project',
    );
    await expect(editor(page)).toContainText('x.storefront.test');
    expect(posts(api, '/v1/projects')).toHaveLength(1);
  });

  test('routes worked out again are said so only when they had been edited', async ({ page }) => {
    let trusted = false;
    await fakeApi(page, {
      setup: setup({
        draft: (_s, path) =>
          path.endsWith('/storefront') ? { ...storefront, registryQuestion: !trusted } : {},
        overrides: {
          'POST /api/v1/setup/registry': () => {
            trusted = true;
            return { body: {} };
          },
        },
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    await page.getByLabel('Add a host, port 80', { exact: true }).fill('x.storefront.test');
    await page.getByLabel('Add a host, port 80', { exact: true }).press('Enter');
    await page
      .getByRole('region', { name: 'Use presets from the Nearhost registry?' })
      .getByRole('button', { name: 'Use them' })
      .click();
    await expect(found(page)).toContainText(
      'The routes were worked out again for ~/Code/storefront.',
    );
    await expect(editor(page)).toBeHidden();
    await expect(found(page).getByRole('list', { name: 'Routes' })).not.toContainText(
      'x.storefront',
    );
  });

  test('an ssh failure is shown once at the folder field, until Try again', async ({ page }) => {
    const api = await fakeApi(page, {
      state: withServer,
      setup: setup({ needsPassword: ['build-box'] }),
    });
    await page.goto('/add/project?server=build-box');
    const folder = field(page, 'Folder');
    await typeFolder(page, '/home/dev/a');
    await expect(page.locator('#project-folder-problem')).toContainText(
      'The server refused the key',
    );
    for (const more of ['p', 'i', '/']) await folder.pressSequentially(more, { delay: 400 });
    const listings = () => api.requests.filter((r) => r.path.startsWith('/api/v1/setup/folders'));
    expect(listings()).toHaveLength(1);
    await expect(page.locator('#project-folder-problem [data-problem]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => listings().length).toBe(2);
  });

  test('a 429 on the folder listing is gone once the listing then works', async ({ page }) => {
    let limited = true;
    await fakeApi(page, {
      setup: setup({
        overrides: {
          'GET /api/v1/setup/folders': () => {
            if (!limited)
              return {
                status: 200,
                body: { path: '/home/ecs', parent: '/home', folders: ['Code'], truncated: false },
              };
            limited = false;
            return {
              status: 429,
              headers: { 'Retry-After': '1' },
              body: {
                error: 'Too many requests',
                title: 'Too many requests from this device',
                status: 429,
                code: 'setup.rate-limited',
              },
            };
          },
        },
      }),
    });
    await page.goto('/add/project');
    const folder = field(page, 'Folder');
    await folder.fill('~/C');
    await expect(page.locator('#project-folder-problem')).toContainText('Too many requests');
    await expect(page.locator('#project-folder-problem')).toBeHidden({ timeout: 5000 });
    await expect(folder).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('route edits stay when a changed .nearhostrc asks for approval, and the next save sends them', async ({
    page,
  }) => {
    let reads = 0;
    const api = await fakeApi(page, {
      setup: setup({
        draft: (_s, path) =>
          path.endsWith('/storefront')
            ? {
                ...storefront,
                needsApproval:
                  reads++ === 0
                    ? []
                    : [
                        {
                          key: 'loopback:6379',
                          kind: 'loopback',
                          port: 6379,
                          text: 'Forward 6379.',
                        },
                      ],
              }
            : {},
      }),
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    await page.getByLabel('Add a host, port 80', { exact: true }).fill('x.storefront.test');
    await page.getByLabel('Add a host, port 80', { exact: true }).press('Enter');
    await primary(page).click();
    await expect(found(page).locator('[data-approvals]')).toContainText('Forward 6379.');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    expect(posts(api, '/v1/projects')).toHaveLength(2);
    expect((routesOf(api) as { hosts: string[] }[])[0].hosts).toEqual(['x.storefront.test']);
  });
});

// Editing and removing a project: storefront (the routes of the preset, saved) and blog, on leto.
const saved = (path = '/home/ecs/Code/storefront') => ({
  name: 'storefront',
  server: 'local',
  path,
  alias: 'storefront.test',
  enabled: true,
  routes: storefront.routes ?? [],
});

function editing(extra: Partial<SetupOptions> = {}, path?: string) {
  return {
    state: {
      projects: { storefront: projectStatus(), blog: projectStatus() },
      sites: {
        storefront: {
          routes: [{ host: 'storefront.test', port: 80, url: 'https://storefront.test' }],
        },
        blog: { routes: [{ host: 'blog.test', port: 3000, url: 'https://blog.test' }] },
      },
    },
    setup: setup({
      projects: [
        saved(path),
        {
          name: 'blog',
          server: 'local',
          path: '/home/ecs/Code/blog',
          alias: 'blog.test',
          enabled: true,
          routes: [{ port: 3000, role: 'web', label: 'web', hosts: [] }],
        },
      ],
      ...extra,
    }),
  };
}

const puts = (api: FakeApi) => api.requests.filter((r) => r.method === 'PUT');

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`edit a project, ${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const width = size.viewport.width;

      test('renames a project with a new address, and opens it under the new name', async ({
        page,
      }) => {
        const api = await fakeApi(page, editing());
        await page.goto('/projects/storefront/edit');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit storefront');
        // The machine is shown, not chosen.
        await expect(page.getByRole('radiogroup', { name: 'Machine' })).toHaveCount(0);
        await expect(page.locator('main')).toContainText('leto');
        await expect(field(page, 'Folder')).toHaveValue('/home/ecs/Code/storefront');
        await expect(field(page, 'Name')).toHaveValue('storefront');
        await expect(field(page, 'Address')).toHaveValue('storefront');
        await expect(
          found(page).getByRole('list', { name: 'Routes' }).getByRole('listitem'),
        ).toHaveText(['storefront.test:80', 'mail.storefront.test:8025', '5432, on leto only']);
        // The folder is looked at once, for what it asks for and advises, with the project's name.
        await expect(found(page)).toContainText('laravel/sail, from the preset');
        expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
          { server: 'local', path: '/home/ecs/Code/storefront', project: 'storefront' },
        ]);
        await expect(found(page)).not.toContainText('The routes were worked out again');

        const save = primary(page, width);
        await expect(save).toHaveText('Save');
        await expect(save).toBeEnabled();
        await field(page, 'Name').fill('shop');
        await field(page, 'Address').fill('store');
        await expect(save).toBeEnabled();
        await expect
          .poll(() => posts(api, '/v1/setup/names').at(-1)?.body)
          .toEqual({
            name: 'shop',
            alias: 'store.test',
            project: 'storefront',
          });
        await save.click();
        await expect(page).toHaveURL(/\/projects\/shop$/);
        expect(puts(api).map((r) => [r.path, r.body])).toEqual([
          [
            '/api/v1/projects/storefront',
            {
              name: 'shop',
              server: 'local',
              path: '/home/ecs/Code/storefront',
              alias: 'store.test',
              enabled: true,
              routes: storefront.routes,
              approve: [],
            },
          ],
        ]);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('shop');
      });

      test('removes a project after the dialog, and goes to the overview', async ({ page }) => {
        const api = await fakeApi(page, editing());
        await page.goto('/projects/storefront/edit');
        const remove = page.getByRole('button', { name: 'Remove storefront' });
        await expect(remove).toBeEnabled();
        await remove.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('Remove storefront?');
        await expect(dialog).toContainText(
          'Nearhost stops serving it and forgets its routes. The folder is left as it is.',
        );
        await dialog.getByRole('button', { name: 'Keep it' }).click();
        await expect(dialog).toBeHidden();
        expect(api.requests.some((r) => r.method === 'DELETE')).toBe(false);
        await remove.click();
        await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
        await expect(page).toHaveURL(/\/$/);
        expect(api.requests.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual([
          '/api/v1/projects/storefront',
        ]);
        expect(api.setup.projects.map((p) => p.name)).toEqual(['blog']);
      });
    });
  }
}

test.describe('edit a project', () => {
  test.use({ viewport: sizes[0].viewport });

  test('changing the folder looks at the new one and takes its routes', async ({ page }) => {
    const api = await fakeApi(page, editing());
    await page.goto('/projects/storefront/edit');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await field(page, 'Folder').fill('~/Code/blog');
    await field(page, 'Folder').press('Enter');
    await expect(found(page)).toContainText('No preset matched');
    await expect(
      found(page).getByRole('list', { name: 'Routes' }).getByRole('listitem'),
    ).toHaveText(['storefront.test:3000']);
    expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
      { server: 'local', path: '/home/ecs/Code/storefront', project: 'storefront' },
      { server: 'local', path: '~/Code/blog', project: 'storefront' },
    ]);
    // The name and address stay the project's own.
    await expect(field(page, 'Name')).toHaveValue('storefront');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    expect(puts(api)[0].body).toMatchObject({
      name: 'storefront',
      path: '/home/ecs/Code/blog',
      alias: 'storefront.test',
      routes: [{ port: 3000, role: 'web', hosts: [] }],
    });
  });

  test('a saved folder outside the home folder stays editable', async ({ page }) => {
    const api = await fakeApi(page, editing({}, '/srv/storefront'));
    await page.goto('/projects/storefront/edit');
    await expect(field(page, 'Folder')).toHaveValue('/srv/storefront');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await expect(page.locator('#project-folder-problem')).toHaveCount(0);
    expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
      { server: 'local', path: '/srv/storefront', project: 'storefront' },
    ]);
    await field(page, 'Name').fill('shop');
    await expect(primary(page)).toBeEnabled();
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/shop$/);
    expect(puts(api)[0].body).toMatchObject({ path: '/srv/storefront' });
  });

  test('a second approval on save is shown, and saved on the next tap', async ({ page }) => {
    let reads = 0;
    const item = (n: number) => ({
      key: `loopback:${n}`,
      kind: 'loopback' as const,
      port: n,
      text: `Forward port ${n} to this machine.`,
    });
    const api = await fakeApi(
      page,
      editing({
        draft: () => ({
          ...storefront,
          needsApproval: reads++ === 0 ? [item(5432)] : [item(5432), item(6379)],
        }),
      }),
    );
    await page.goto('/projects/storefront/edit');
    const asks = found(page).locator('[data-approvals]');
    await expect(asks).toContainText('Forward port 5432 to this machine.');
    await expect(asks).toContainText('Saving storefront approves these.');
    await primary(page).click();
    await expect(asks).toContainText('The .nearhostrc changed. Check what it asks for now.');
    await expect(asks).toContainText('Forward port 6379 to this machine.');
    await page.waitForTimeout(300);
    expect(puts(api)).toHaveLength(1);
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    expect(puts(api)[1].body).toMatchObject({ approve: ['loopback:5432', 'loopback:6379'] });
  });

  test('an unknown project is not found', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/projects/nosuch/edit');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await expect(page.getByRole('link', { name: 'Go to the overview' })).toBeVisible();
  });

  test('a failed read can be tried again', async ({ page }) => {
    await fakeApi(page, editing());
    let calls = 0;
    await page.route('**/api/v1/setup/projects/storefront', async (route) => {
      if (calls++ > 0) return route.fallback();
      return route.fulfill({
        status: 500,
        contentType: 'application/problem+json',
        body: JSON.stringify({ error: 'Broke', title: 'Broke', status: 500, code: 'x' }),
      });
    });
    await page.goto('/projects/storefront/edit');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit storefront');
  });

  test('a rename whose answer is lost but landed opens the project', async ({ page }) => {
    const api = await fakeApi(page, editing());
    await page.route('**/api/v1/projects/storefront', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      api.setup.projects[0].name = 'shop';
      api.state.projects = { shop: projectStatus(), blog: projectStatus() };
      api.state.sites = { shop: { routes: [] }, blog: { routes: [] } };
      api.state.seq++;
      return route.abort('connectionreset');
    });
    await page.goto('/projects/storefront/edit');
    await field(page, 'Name').fill('shop');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/shop$/);
  });

  test('a removal whose answer is lost but landed goes to the overview', async ({ page }) => {
    const api = await fakeApi(page, editing());
    await page.route('**/api/v1/projects/storefront', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      api.setup.projects.shift();
      api.state.sites = { blog: { routes: [] } };
      api.state.seq++;
      return route.abort('connectionreset');
    });
    await page.goto('/projects/storefront/edit');
    await page.getByRole('button', { name: 'Remove storefront' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('a rate-limited removal says when to try again, and waits', async ({ page }) => {
    await fakeApi(
      page,
      editing({
        overrides: {
          'DELETE /api/v1/projects/storefront': () => ({
            status: 429,
            headers: { 'Retry-After': '2' },
            body: {
              error: 'Too many',
              title: 'Too many requests from this device',
              status: 429,
              code: 'setup.rate-limited',
            },
          }),
        },
      }),
    );
    await page.goto('/projects/storefront/edit');
    await page.getByRole('button', { name: 'Remove storefront' }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: 'Remove', exact: true });
    await confirm.click();
    await expect(dialog).toContainText(/Try again in 0:0[12]\./);
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeEnabled({ timeout: 5000 });
  });

  test('saving and removing wait for the connection, and say why', async ({ page }) => {
    const api = await fakeApi(page, { ...editing(), open: false });
    await page.goto('/projects/storefront/edit');
    await expect(page.locator('#connection-reason')).toContainText('Connecting to leto.');
    await expect(primary(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Remove storefront' })).toBeDisabled();
    expect(posts(api, '/v1/setup/detect')).toHaveLength(0);
  });

  test('Cancel asks first once something is changed', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/projects/storefront/edit');
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto('/projects/storefront/edit');
    await field(page, 'Name').fill('shop');
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toContainText('Discard this?');
  });

  test('the preview page has an Edit action', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/projects/storefront');
    const edit = page.getByRole('link', { name: 'Edit', exact: true });
    await expect(edit).toHaveAttribute('href', '/projects/storefront/edit');
    const box = (await edit.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await edit.click();
    await expect(page).toHaveURL(/\/projects\/storefront\/edit$/);
  });

  test('the last host of a web route is kept while another web route has none', async ({
    page,
  }) => {
    const api = await fakeApi(page, editing());
    await page.goto('/projects/storefront/edit');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    await editor(page).getByRole('button', { name: 'Remove mail.storefront.test' }).click();
    await expect(editor(page)).toContainText('Only one web route can go without names.');
    await expect(editor(page).getByText('mail.storefront.test')).toBeVisible();
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    expect(JSON.stringify(puts(api)[0].body)).toContain('mail.storefront.test');
  });

  test('a host that is already used is refused with its text kept', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/projects/storefront/edit');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    const add = editor(page).getByLabel('Add a host, port 8025');
    await add.fill('MAIL.storefront.test');
    await add.press('Enter');
    await expect(editor(page)).toContainText('Already used.');
    await expect(add).toHaveValue('MAIL.storefront.test');
    await add.fill('storefront.test');
    await expect(editor(page)).not.toContainText('Already used.');
    await add.press('Enter');
    await expect(editor(page)).toContainText('Already used.');
    await expect(add).toHaveValue('storefront.test');
    await add.fill('blog.storefront.test');
    await add.press('Enter');
    await expect(add).toHaveValue('');
    await expect(editor(page).getByText('blog.storefront.test')).toBeVisible();
  });

  test('what is typed to add a host stays with its route when routes reorder', async ({ page }) => {
    const two = [
      { port: 80, role: 'web' as const, label: 'web', hosts: ['shop.test'] },
      { port: 8025, role: 'web' as const, label: 'mail', hosts: ['mail.shop.test'] },
    ];
    await fakeApi(page, {
      ...editing(),
      setup: setup({
        projects: [{ ...saved(), alias: 'main.test', routes: two }],
        draft: () => ({ alias: 'main.test', routes: two }),
      }),
    });
    await page.goto('/projects/storefront/edit');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    await editor(page).getByLabel('Add a host, port 8025').fill('typed.shop.test');
    // Taking its last host makes port 8025 the primary: it moves first.
    await editor(page).getByRole('button', { name: 'Remove mail.shop.test' }).click();
    await expect(editor(page).getByLabel('Add a host, port 8025')).toHaveValue('typed.shop.test');
    await expect(editor(page).getByLabel('Add a host, port 80', { exact: true })).toHaveValue('');
  });
});

/** The state of a leto that has an agent's proposal for the storefront folder waiting. */
function proposed(extra: Partial<Proposal> = {}, setupExtra: Partial<SetupOptions> = {}) {
  return {
    state: {
      projects: {},
      sites: {},
      approvals: [
        requests.proposal('a1', {
          Path: '/home/ecs/Code/storefront',
          Name: 'shop',
          Web: 80,
          ...extra,
        }),
      ],
      ...withServer,
    },
    setup: setup(setupExtra),
  };
}

const bannerOpen = 'An agent asked to add this. Nothing runs until you add it.';
const bannerEnded = 'The agent stopped waiting. You can still add the project.';

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`an agent's proposal, ${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const width = size.viewport.width;

      test('opens pre-filled from the request, takes a changed name, and adds with the proposal', async ({
        page,
      }) => {
        const api = await fakeApi(page, proposed());
        await page.goto('/approve/a1');
        await page.locator('main').getByRole('link', { name: 'Review and add' }).click();
        await expect(page).toHaveURL(/\/add\/project\?proposal=a1$/);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a project');
        await expect(page.locator('main')).toContainText(bannerOpen);
        // The machine is the proposal's, shown as text and not a choice.
        await expect(page.getByRole('radiogroup', { name: 'Machine' })).toHaveCount(0);
        await expect(page.locator('.where')).toHaveText('leto');
        await expect(field(page, 'Folder')).toHaveValue('/home/ecs/Code/storefront');
        // Detect ran at once; its name gave way to the proposal's, and the address follows.
        await expect(found(page)).toContainText(/Found in .*\/Code\/storefront/);
        await expect(field(page, 'Name')).toHaveValue('shop');
        await expect(field(page, 'Address')).toHaveValue('shop');
        expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
          { server: 'local', path: '/home/ecs/Code/storefront' },
        ]);
        // Nothing is changed yet, so Cancel leaves without asking, and does not decline.
        await expect(primary(page, width)).toHaveText('Add shop');
        await field(page, 'Name').fill('shop2');
        await expect(field(page, 'Address')).toHaveValue('shop2');
        await primary(page, width).click();
        await expect(page).toHaveURL(/\/projects\/shop2$/);
        const body = posts(api, '/v1/projects')[0].body as Record<string, unknown>;
        expect(body).toMatchObject({
          name: 'shop2',
          server: 'local',
          path: '/home/ecs/Code/storefront',
          alias: 'shop2.test',
          proposal: 'a1',
        });
        expect(api.state.approvals ?? []).toEqual([]);
        expect(posts(api, '/v1/proposals/a1/decline')).toEqual([]);
      });

      test('Cancel goes back to the request without declining it', async ({ page }) => {
        const api = await fakeApi(page, proposed());
        await page.goto('/add/project?proposal=a1');
        await expect(field(page, 'Name')).toHaveValue('shop');
        await page.getByRole('link', { name: 'Cancel' }).click();
        await expect(page).toHaveURL(/\/approve\/a1$/);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add shop to Nearhost?');
        expect(posts(api, '/v1/proposals/a1/decline')).toEqual([]);
        // Once something is changed it asks first.
        await page.goto('/add/project?proposal=a1');
        await expect(field(page, 'Name')).toHaveValue('shop');
        await field(page, 'Name').fill('other');
        await page.getByRole('link', { name: 'Cancel' }).click();
        await expect(page.getByRole('dialog')).toContainText('Discard this?');
      });

      test('a proposed port becomes the web route of a folder with none', async ({ page }) => {
        const api = await fakeApi(
          page,
          proposed(
            { Path: '/home/ecs/Code/billing', Name: '', Web: 8000 },
            { draft: () => ({ name: 'billing', alias: 'billing.test', routes: [] }) },
          ),
        );
        await page.goto('/add/project?proposal=a1');
        await expect(field(page, 'Name')).toHaveValue('billing');
        await expect(
          found(page).getByRole('list', { name: 'Routes' }).getByRole('listitem'),
        ).toHaveText(['billing.test:8000']);
        await primary(page, width).click();
        await expect(page).toHaveURL(/\/projects\/billing$/);
        const body = posts(api, '/v1/projects')[0].body as { routes: unknown; proposal: string };
        expect(body.routes).toEqual([{ port: 8000, role: 'web', label: 'web', hosts: [] }]);
        expect(body.proposal).toBe('a1');
      });

      test('a proposal on a server is a project on that server, fixed to it', async ({ page }) => {
        const api = await fakeApi(
          page,
          proposed({ Origin: 'build-box', Path: '/home/dev/api', Name: 'api', Web: 0 }),
        );
        await page.goto('/add/project?proposal=a1');
        await expect(page.locator('.where')).toHaveText('build-box');
        await expect(found(page)).toContainText('api.test:3000');
        expect(posts(api, '/v1/setup/detect').map((r) => r.body)).toEqual([
          { server: 'build-box', path: '/home/dev/api' },
        ]);
      });

      test('a proposal that ends while the form is open still adds, without it', async ({
        page,
      }) => {
        const api = await fakeApi(page, proposed());
        await page.goto('/add/project?proposal=a1');
        await expect(page.locator('main')).toContainText(bannerOpen);
        await expect(primary(page, width)).toBeEnabled();
        api.state.approvals = [];
        await api.send(envelope(5, { kind: 'ended', id: 'a1' }));
        await expect(page.locator('main')).toContainText(bannerEnded);
        await expect(page.locator('main')).not.toContainText(bannerOpen);
        await expect(field(page, 'Name')).toHaveValue('shop');
        await primary(page, width).click();
        await expect(page).toHaveURL(/\/projects\/shop$/);
        const body = posts(api, '/v1/projects')[0].body as Record<string, unknown>;
        expect(body.name).toBe('shop');
        expect('proposal' in body).toBe(false);
      });

      test('a save answered with the proposal-ended warning is a success, shown on the page', async ({
        page,
      }) => {
        const api = await fakeApi(page, proposed());
        await page.route('**/api/v1/projects', async (route) => {
          if (route.request().method() !== 'POST') return route.fallback();
          api.state.projects = { shop: projectStatus() };
          api.state.sites = { shop: { routes: [] } };
          api.state.approvals = [];
          return route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              name: 'shop',
              server: 'local',
              path: '/home/ecs/Code/storefront',
              alias: 'shop.test',
              enabled: true,
              routes: [],
              warnings: [
                {
                  level: 'warning',
                  code: 'setup.proposal-ended',
                  title: "shop was saved, but the agent's proposal was no longer waiting.",
                },
              ],
            }),
          });
        });
        await page.goto('/add/project?proposal=a1');
        await expect(primary(page, width)).toBeEnabled();
        await primary(page, width).click();
        await expect(page).toHaveURL(/\/projects\/shop$/);
        await expect(page.locator('[data-warning="setup.proposal-ended"]')).toContainText(
          "shop was saved, but the agent's proposal was no longer waiting.",
        );
      });

      test('a proposal from a removed server cannot be added, even by its link', async ({
        page,
      }) => {
        const api = await fakeApi(page, proposed({ Origin: 'mini', Path: '/home/dev/api' }));
        await page.goto('/add/project?proposal=a1');
        const main = page.locator('main');
        await expect(main).toContainText(
          'mini is no longer in Nearhost, so this project can’t be added. Decline it to tell the agent.',
        );
        await expect(main.getByRole('textbox')).toHaveCount(0);
        await main.getByRole('link', { name: 'Back to the request' }).click();
        await expect(page).toHaveURL(/\/approve\/a1$/);
        expect(posts(api, '/v1/setup/detect')).toEqual([]);
      });

      test('another folder typed after the proposal gets what detect found', async ({ page }) => {
        await fakeApi(page, proposed());
        await page.goto('/add/project?proposal=a1');
        await expect(field(page, 'Name')).toHaveValue('shop');
        await field(page, 'Folder').fill('~/Code/blog');
        await field(page, 'Folder').press('Enter');
        await expect(field(page, 'Name')).toHaveValue('blog');
      });

      test('a proposal that is not waiting when the form opens says so', async ({ page }) => {
        const api = await fakeApi(page, proposed());
        await page.goto('/add/project?proposal=nope');
        const main = page.locator('main');
        await expect(main).toContainText('This request is no longer waiting.');
        await expect(main.getByRole('textbox')).toHaveCount(0);
        await expect(main.getByRole('link', { name: 'Back to the overview' })).toHaveAttribute(
          'href',
          '/',
        );
        await main.getByRole('link', { name: 'Add a project' }).click();
        await expect(page).toHaveURL(/\/add\/project$/);
        await expect(field(page, 'Folder')).toBeVisible();
        expect(posts(api, '/v1/setup/detect')).toEqual([]);
      });

      test('Add waits for the connection, and says why', async ({ page }) => {
        const api = await fakeApi(page, { ...proposed(), open: false });
        await page.goto('/add/project?proposal=a1');
        await expect(page.locator('#connection-reason')).toContainText('Connecting to leto.');
        await expect(primary(page, width)).toBeDisabled();
        expect(posts(api, '/v1/setup/detect')).toHaveLength(0);
      });
    });
  }
}

test.describe('fixes to the project form', () => {
  test('a routes-only edit makes Cancel ask first', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/projects/storefront/edit');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    const add = editor(page).getByLabel('Add a host, port 8025');
    await add.fill('blog.storefront.test');
    await add.press('Enter');
    await expect(editor(page).getByText('blog.storefront.test')).toBeVisible();
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toContainText('Discard this?');
  });

  test('a folder whose first look failed is looked at again on leaving the field', async ({
    page,
  }) => {
    const api = await fakeApi(page, {
      state: { projects: {}, sites: {}, ...withServer },
      setup: setup(),
    });
    let first = true;
    await page.route('**/api/v1/setup/detect', (route) => {
      if (!first) return route.fallback();
      first = false;
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'x', title: 'the folder could not be read', status: 500 }),
      });
    });
    await page.goto('/add/project');
    await field(page, 'Folder').fill('/home/ecs/Code/storefront');
    await field(page, 'Folder').press('Tab');
    await expect(page.locator('#project-folder-problem')).toContainText(
      'the folder could not be read',
    );
    await field(page, 'Folder').focus();
    await field(page, 'Name').focus();
    await expect(found(page)).toContainText(/Found in .*\/Code\/storefront/);
    // The first look was refused before the fake core saw it: this is the second.
    expect(posts(api, '/v1/setup/detect')).toHaveLength(1);
  });
});

test.describe('the whole-branch review fixes', () => {
  test.use({ viewport: sizes[0].viewport });

  /** Holds the core's answer to route until the returned function is called. */
  async function hold(page: Page, url: string) {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(url, async (route) => {
      await held;
      return route.fallback();
    });
    return release;
  }

  // The routes the folder's look finds now: other than the saved ones.
  const lookedAgain = [{ port: 3000, role: 'web' as const, label: 'web', hosts: [] }];

  test('Enter on the saved folder keeps the saved routes', async ({ page }) => {
    const api = await fakeApi(page, editing({ draft: () => ({ routes: lookedAgain }) }));
    await page.goto('/projects/storefront/edit');
    await expect.poll(() => posts(api, '/v1/setup/detect').length).toBe(1);
    await field(page, 'Folder').press('Enter');
    await expect.poll(() => posts(api, '/v1/setup/detect').length).toBe(2);
    await expect(
      found(page).getByRole('list', { name: 'Routes' }).getByRole('listitem'),
    ).toHaveText(['storefront.test:80', 'mail.storefront.test:8025', '5432, on leto only']);
    await expect(found(page)).not.toContainText('The routes were worked out again');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    expect(puts(api)[0].body).toMatchObject({ routes: storefront.routes });
  });

  test('a registry answer in edit mode works the saved routes out again, and says so', async ({
    page,
  }) => {
    let trusted = false;
    await fakeApi(
      page,
      editing({
        draft: () => (trusted ? { routes: lookedAgain } : { registryQuestion: true }),
        overrides: {
          'POST /api/v1/setup/registry': () => {
            trusted = true;
            return { body: {} };
          },
        },
      }),
    );
    await page.goto('/projects/storefront/edit');
    await page
      .getByRole('region', { name: 'Use presets from the Nearhost registry?' })
      .getByRole('button', { name: 'Use them' })
      .click();
    await expect(found(page)).toContainText(
      'The routes were worked out again for /home/ecs/Code/storefront.',
    );
    await expect(
      found(page).getByRole('list', { name: 'Routes' }).getByRole('listitem'),
    ).toHaveText(['storefront.test:3000']);
  });

  test('a name typed while the folder is looked at is kept', async ({ page }) => {
    await fakeApi(page, { setup: setup() });
    const release = await hold(page, '**/api/v1/setup/detect');
    await page.goto('/add/project');
    await field(page, 'Folder').fill('~/Code/storefront');
    await field(page, 'Folder').press('Enter');
    await expect(found(page)).toContainText('Looking at');
    await field(page, 'Name').fill('shop');
    release();
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await expect(field(page, 'Name')).toHaveValue('shop');
    await expect(field(page, 'Address')).toHaveValue('shop');
  });

  test('Add waits for the names check', async ({ page }) => {
    await fakeApi(page, { setup: setup() });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await expect(primary(page)).toBeEnabled();
    const release = await hold(page, '**/api/v1/setup/names');
    await field(page, 'Name').fill('shop');
    await page.waitForTimeout(600);
    await expect(primary(page)).toBeDisabled();
    release();
    await expect(primary(page)).toBeEnabled();
  });

  test('the project page never says there is no project while the state catches up', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const seen = { missing: false };
      (window as unknown as { seen: typeof seen }).seen = seen;
      new MutationObserver(() => {
        if (document.body?.textContent?.includes('There is no project called')) seen.missing = true;
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await fakeApi(page, { setup: setup({ configDelay: 1500 }) });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('storefront');
    await expect(page.locator('main')).not.toContainText('Starting storefront…');
    expect(
      await page.evaluate(() => (window as unknown as { seen: { missing: boolean } }).seen),
    ).toEqual({ missing: false });
  });

  test('a project the state has not caught up with is shown as starting', async ({ page }) => {
    await fakeApi(page, { setup: setup({ configDelay: 5000 }) });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/, { timeout: 6000 });
    await expect(
      page.getByRole('status').filter({ hasText: 'Starting storefront…' }),
    ).toBeVisible();
    await expect(page.locator('main')).not.toContainText('There is no project called');
    await expect(page.getByRole('status').filter({ hasText: 'Starting storefront…' })).toBeHidden({
      timeout: 6000,
    });
  });

  test('Back after adding goes where the form was opened from, not to the form', async ({
    page,
  }) => {
    await fakeApi(page, { setup: setup() });
    await page.goto('/');
    await page.locator('main a[href$="/add/project"]').click();
    await expect(page).toHaveURL(/\/add\/project$/);
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
  });

  test('a lost add whose state read fails too counts as added once the connection is back', async ({
    page,
  }) => {
    const api = await fakeApi(page, { setup: setup() });
    let down = false;
    await page.route('**/api/v1/state', (route) =>
      down ? route.abort('connectionreset') : route.fallback(),
    );
    let adds = 0;
    await page.route('**/api/v1/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      adds++;
      // The core saved it, then the connection dropped before the answer, and stays down a while.
      api.setup.projects.push(saved());
      api.state.projects = { storefront: projectStatus() };
      api.state.sites = { storefront: { routes: [] } };
      api.state.seq++;
      down = true;
      await api.drop();
      return route.abort('connectionreset');
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page.locator('[data-connection]')).toHaveText("Can't reach leto");
    await expect(page).toHaveURL(/\/add\/project$/);
    down = false;
    await expect(page).toHaveURL(/\/projects\/storefront$/, { timeout: 15_000 });
    expect(adds).toBe(1);
    await expect(page.locator('#project-problem')).toHaveCount(0);
  });

  test('a lost add that lands after the user left the form never moves them', async ({ page }) => {
    const api = await fakeApi(page, { setup: setup() });
    let down = false;
    await page.route('**/api/v1/state', (route) =>
      down ? route.abort('connectionreset') : route.fallback(),
    );
    await page.route('**/api/v1/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      api.setup.projects.push(saved());
      api.state.projects = { storefront: projectStatus() };
      api.state.sites = { storefront: { routes: [] } };
      api.state.seq++;
      down = true;
      await api.drop();
      return route.abort('connectionreset');
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page.locator('[data-connection]')).toHaveText("Can't reach leto");
    // The save waits for the connection; the user leaves meanwhile.
    await page.getByRole('link', { name: 'Cancel' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/\/$/);
    const entries = await page.evaluate(() => history.length);
    const reads = () => api.requests.filter((r) => r.path === '/api/v1/state').length;
    const before = reads();
    down = false;
    await expect.poll(reads, { timeout: 15_000 }).toBeGreaterThan(before);
    await expect(page.locator('[data-connection]')).not.toHaveText("Can't reach leto");
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(/\/$/);
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  });

  test('after a lost add, the next tap refused as taken is the add found in place', async ({
    page,
  }) => {
    const api = await fakeApi(page, { setup: setup() });
    let down = false;
    await page.route('**/api/v1/state', (route) =>
      down ? route.abort('connectionreset') : route.fallback(),
    );
    let first = true;
    await page.route('**/api/v1/projects', async (route) => {
      if (route.request().method() !== 'POST' || !first) return route.fallback();
      first = false;
      api.setup.projects.push(saved());
      api.state.projects = { storefront: projectStatus() };
      api.state.sites = { storefront: { routes: [] } };
      down = true;
      return route.abort('connectionreset');
    });
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    await primary(page).click();
    await expect(page.locator('#project-problem')).toContainText('No answer came back');
    // The connection is back, and the state with the project in it reaches the app.
    down = false;
    const reads = () => api.requests.filter((r) => r.path === '/api/v1/state').length;
    const before = reads();
    await api.send(envelope(api.state.seq + 1, { kind: 'config' }));
    await expect.poll(reads).toBeGreaterThan(before);
    await page.waitForTimeout(200);
    await primary(page).click();
    await expect(page).toHaveURL(/\/projects\/storefront$/);
    // The second add reached the fake core (the first was aborted before it), which refused it.
    expect(posts(api, '/v1/projects')).toHaveLength(1);
    expect(api.setup.projects.map((p) => p.name)).toEqual(['storefront']);
  });
});

test.describe('a problem on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('is scrolled into view and focused after a failed add', async ({ page }) => {
    await fakeApi(page, { setup: setup() });
    await page.route('**/api/v1/projects', (route) =>
      route.request().method() === 'POST' ? route.abort('connectionreset') : route.fallback(),
    );
    await page.goto('/add/project');
    await chooseFolder(page, '~/Code/st', '~/Code/storefront');
    // The primary action is in the bottom bar; the top of the form is scrolled away.
    await expect(primary(page, 390)).toBeEnabled();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByRole('heading', { level: 1 })).not.toBeInViewport();
    await primary(page, 390).click();
    const problem = page.locator('#project-problem');
    await expect(problem).toContainText('No answer came back');
    await expect(problem).toBeInViewport();
    await expect(problem).toBeFocused();
  });
});

// A Windows server's project: stored as /C:/Users/ecs/proj, shown and typed as C:\Users\ecs\proj.
test.describe('a Windows project path', () => {
  const stored = '/C:/Users/ecs/proj';
  const windows = (path?: string) =>
    editing(
      {
        draft: (_server, p) => (p.startsWith('/C:/') ? storefront : {}),
        homes: { local: '/C:/Users/ecs' },
      },
      path ?? stored,
    );

  test('edit shows C:\\…, saves without touching the folder, and sends the stored path', async ({
    page,
  }) => {
    const api = await fakeApi(page, windows());
    await page.goto('/projects/storefront/edit');
    await expect(field(page, 'Folder')).toHaveValue('C:\\Users\\ecs\\proj');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    expect(posts(api, '/v1/setup/detect').map((r) => (r.body as { path: string }).path)).toEqual([
      stored,
    ]);
    const save = primary(page);
    await expect(save).toBeEnabled();
    await found(page).getByRole('button', { name: 'Edit routes' }).click();
    await page.getByLabel('Add a host, port 80', { exact: true }).fill('x.storefront.test');
    await page.getByLabel('Add a host, port 80', { exact: true }).press('Enter');
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(() => puts(api).length).toBe(1);
    expect((puts(api)[0].body as { path: string }).path).toBe(stored);
  });

  test('a typed C:\\ path is detected in the stored form', async ({ page }) => {
    const api = await fakeApi(page, windows());
    await page.goto('/projects/storefront/edit');
    await expect(found(page)).toContainText('laravel/sail, from the preset');
    await field(page, 'Folder').fill('C:\\Users\\ecs\\other');
    await field(page, 'Folder').press('Enter');
    await expect
      .poll(() => posts(api, '/v1/setup/detect').map((r) => (r.body as { path: string }).path))
      .toContain('/C:/Users/ecs/other');
  });
});
