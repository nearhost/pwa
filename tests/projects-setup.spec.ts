// Adding a project from the app: the machine, the folder with suggestions, what the core finds
// there (the draft), the name and address checked as they are typed, what the folder's
// .nearhostrc asks for, and the save, through to the project's page.
import { expect, test, type Page } from './test.js';
import { fakeApi, type FakeApi, type SetupOptions } from './fake-api.js';
import { schemes, sizes } from './sizes.js';
import type { Draft } from '../src/lib/api/types.js';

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

/** Types into the folder field and chooses a suggestion. */
async function chooseFolder(page: Page, typed: string, choice: string) {
  await field(page, 'Folder').pressSequentially(typed);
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
        await page.locator('main').getByRole('link', { name: 'Add project' }).click();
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
        await field(page, 'Folder').pressSequentially('~/Code/storef');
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
    expect(posts(api, '/v1/setup/names').at(-1)?.body).toEqual({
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
    await field(page, 'Folder').pressSequentially('/etc/ng');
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
    await field(page, 'Folder').fill('~/Code/storefront');
    await field(page, 'Folder').press('Enter');
    await expect(primary(page)).toBeDisabled();
    expect(posts(api, '/v1/setup/detect')).toHaveLength(0);
    await expect(field(page, 'Folder')).toHaveAttribute('aria-describedby', 'connection-reason');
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
          'storefront.test:80',
          'blog.storefront.test:80',
          'mail:8025',
          '5432, on leto only',
        ]);

        await primary(page, size.viewport.width).click();
        await expect(page).toHaveURL(/\/projects\/storefront$/);
        expect(routesOf(api)).toEqual([
          { port: 80, role: 'web', label: 'web', hosts: ['blog.storefront.test'] },
          { port: 8025, role: 'web', label: 'mail', hosts: [] },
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
    await folder.pressSequentially('/home/dev/a');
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
