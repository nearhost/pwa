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
