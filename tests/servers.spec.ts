// Adding a server from the app: the form, the aside that connects from the core's machine step by
// step (host key, the machine's key, signing in with it or with a password once), and the save.
import { expect, test, type Page } from './test.js';
import { envelope, fakeApi, type FakeApi, type SetupOptions } from './fake-api.js';
import { schemes, sizes } from './sizes.js';
import { project } from './fixtures.js';

const buildBox = { alias: 'build-box', host: 'build.lan', user: 'dev', port: 22 };

const aside = (page: Page) => page.getByRole('region', { name: 'Connecting from leto' });
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

/** The primary action where it is at this width: in the header from 768px, else the bottom bar. */
function primary(page: Page, width: number) {
  const where = width >= 768 ? '[data-setup-header]' : '[data-setup-bottom]';
  return page.locator(where).getByRole('button');
}

/** Delays the core's answer to POST /v1/servers until the returned function is called. */
async function holdAdd(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/servers', async (route) => {
    if (route.request().method() === 'POST') await held;
    return route.fallback();
  });
  return release;
}

/** Every request the app made, as recorded, with no install-key password but the mask. */
function neverShows(api: FakeApi, secret: string) {
  for (const r of api.requests) {
    expect(r.path).not.toContain(encodeURIComponent(secret));
    expect(JSON.stringify(r.body ?? null)).not.toContain(secret);
  }
}

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const width = size.viewport.width;

      test('adds a server from the SSH config with a key on leto', async ({ page }) => {
        const api = await fakeApi(page, {
          // ssh -G resolves the alias to the host it names.
          setup: {
            sshHosts: [buildBox],
            hostKeys: { 'build-box': { known: 'yes', host: 'build.lan' } },
          },
        });
        await page.goto('/add/server');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a server');
        await expect(page.locator('main')).toContainText(
          'leto connects to the server over SSH and serves its projects here. Nothing is installed on this device.',
        );

        // The primary action is in the header on an iPad and in the bottom bar on a phone, and off
        // until there is a name and the aside has signed in.
        const add = primary(page, width);
        await expect(add).toBeVisible();
        await expect(add).toBeDisabled();
        const other = page.locator(width >= 768 ? '[data-setup-bottom]' : '[data-setup-header]');
        await expect(other.getByRole('button')).toBeHidden();
        if (width < 768) {
          const bar = (await page.locator('[data-setup-bottom]').boundingBox())!;
          expect(bar.y + bar.height).toBeGreaterThan(size.viewport.height - 2);
        }
        await expect(page.getByRole('button', { name: 'Connect' })).toHaveCount(0);

        // Tapping a host of the SSH config fills the fields with it.
        const config = page.getByRole('group', { name: 'From the SSH config on leto' });
        await config.getByRole('button', { name: /^build-box/ }).click();
        await expect(field(page, 'Name')).toHaveValue('build-box');
        await expect(field(page, 'Host')).toHaveValue('build.lan');
        await expect(field(page, 'User')).toHaveValue('dev');
        await expect(field(page, 'Port')).toHaveValue('22');
        await expect(page.getByRole('radio', { name: 'A key on leto' })).toBeChecked();
        await expect(page.locator('main')).toContainText(
          "Once it's added, agents working on build-box can ask to add projects with /nearhost add.",
        );
        await expect(add).toHaveText('Add build-box');
        await expect(add).toBeEnabled();

        // One tap checks the connection and then adds, and shows what it is doing meanwhile.
        const release = await holdAdd(page);
        await add.click();
        const steps = aside(page).getByRole('listitem');
        await expect(steps).toHaveText([
          'Reached build.lan on port 22',
          /Trusted its host key\s*SHA256:fakehostkeyfingerprint ED25519/,
          'Signing in with /home/ecs/.ssh/id_ed25519',
          'Signed in',
        ]);
        await expect(add).toHaveText('Adding…');
        await expect(add).toHaveAttribute('aria-busy', 'true');
        await expect(add).toBeDisabled();
        release();
        await expect(page).toHaveURL(/\/#machine-build-box$/);
        expect(api.setup.servers).toEqual([{ name: 'build-box', sshHost: 'build-box' }]);
        const adds = api.requests.filter(
          (r) => r.method === 'POST' && r.path === '/api/v1/servers',
        );
        expect(adds).toHaveLength(1);
        if (width >= 1024) {
          await expect(page.getByRole('navigation', { name: 'Nearhost' })).toContainText(
            'build-box',
          );
        }
      });
    });
  }
}

test.describe('adding a server', () => {
  test.use({ viewport: sizes[0].viewport, colorScheme: 'dark' });

  const typed: SetupOptions = {
    hostKeys: { 'dev@build.lan': { known: 'no' } },
    needsPassword: ['dev@build.lan'],
  };

  async function fill(page: Page) {
    await field(page, 'Name').fill('build-box');
    await field(page, 'Host').fill('build.lan');
    await field(page, 'User').fill('dev');
  }

  test('signs in with a password, refused once, and adds it', async ({ page }) => {
    const api = await fakeApi(page, { setup: typed });
    await page.goto('/add/server');
    await fill(page);
    await page.getByRole('radio', { name: 'Password' }).click();
    const add = primary(page, sizes[0].viewport.width);
    await add.click();
    await expect(add).toHaveText('Connecting…');
    await expect(add).toBeDisabled();

    // The key it shows is trusted only on the user's tap.
    await expect(aside(page)).toContainText('build.lan shows this key');
    await expect(aside(page)).toContainText('SHA256:fakehostkeyfingerprint ED25519');
    await expect(aside(page)).toContainText('Trust it only if this is the server you expect.');
    expect(api.setup.trusted.size).toBe(0);
    await expect(aside(page).getByRole('button', { name: 'Trust this key' })).toBeFocused();
    await aside(page).getByRole('button', { name: 'Trust this key' }).click();
    await expect(aside(page)).toContainText('Trusted its host key');
    expect(api.requests.some((r) => r.path === '/api/v1/servers')).toBe(false);

    await expect(aside(page)).toContainText('dev@build.lan asks for a password');
    await expect(aside(page)).toContainText(
      "It goes to leto, which uses it once to install its key. Nearhost doesn't keep it.",
    );
    const password = aside(page).getByLabel('Password for dev@build.lan');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(password).toHaveAttribute('autocomplete', 'current-password');
    await expect(password).toBeFocused();
    await password.fill('wrong guess');
    await aside(page).getByRole('button', { name: 'Sign in' }).click();

    await expect(aside(page)).toContainText('dev@build.lan refused that password');
    await expect(aside(page)).toContainText('2 tries left');
    await expect(password).toHaveValue('');
    await expect(password).toHaveAttribute('aria-invalid', 'true');
    await expect(aside(page)).toContainText(
      'Check the user on the left too. Some servers only take keys: if so, sign in with a key on leto instead.',
    );
    await expect(aside(page).getByRole('button', { name: 'Use a key on leto' })).toBeVisible();

    await password.fill('correct horse');
    await aside(page).getByRole('button', { name: 'Try again' }).click();
    await expect(aside(page)).toContainText("Installed leto's key and signed in");
    await expect(password).toBeHidden();
    // No second tap on Add: it goes on to the server by itself.
    await expect(page).toHaveURL(/\/#machine-build-box$/);
    expect(api.setup.servers).toEqual([{ name: 'build-box', sshHost: 'dev@build.lan' }]);
    expect(api.requests.filter((r) => r.path === '/api/v1/servers')).toHaveLength(1);

    const installs = api.requests.filter((r) => r.path === '/api/v1/setup/ssh/install-key');
    expect(installs.map((r) => r.body)).toEqual([
      { sshHost: 'dev@build.lan', fingerprint: 'SHA256:fakehostkeyfingerprint', password: '•' },
      { sshHost: 'dev@build.lan', fingerprint: 'SHA256:fakehostkeyfingerprint', password: '•' },
    ]);
    neverShows(api, 'wrong guess');
    neverShows(api, 'correct horse');
    expect(page.url()).not.toContain('horse');
    const stored = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(stored).not.toContain('horse');
  });

  test('a key the server refuses asks for the password, then adds without another tap', async ({
    page,
  }) => {
    const api = await fakeApi(page, {
      setup: { ...typed, hostKeys: { 'dev@build.lan': { known: 'yes' } } },
    });
    await page.goto('/add/server');
    await fill(page);
    await page.getByRole('button', { name: 'Add build-box' }).click();
    const password = aside(page).getByLabel('Password for dev@build.lan');
    await expect(password).toBeFocused();
    expect(api.requests.some((r) => r.path === '/api/v1/servers')).toBe(false);
    await password.fill('correct horse');
    await aside(page).getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/#machine-build-box$/);
    expect(api.requests.filter((r) => r.path === '/api/v1/servers')).toHaveLength(1);
    neverShows(api, 'correct horse');
  });

  test('stops at a host key that changed, with its fix and no trust', async ({ page }) => {
    const api = await fakeApi(page, {
      setup: {
        hostKeys: { 'dev@build.lan': { known: 'changed' } },
        overrides: {
          'POST /api/v1/setup/ssh/check': () => ({
            status: 409,
            body: {
              error: 'The host key has changed',
              title: 'The host key has changed',
              status: 409,
              code: 'ssh.host-key-changed',
              fix: [
                { text: 'If the server was rebuilt, remove its old key on leto:' },
                { command: 'ssh-keygen -R build.lan' },
              ],
            },
          }),
        },
      },
    });
    await page.goto('/add/server');
    await fill(page);
    await page.getByRole('button', { name: 'Add build-box' }).click();
    await expect(aside(page)).toContainText(
      'build.lan shows a different key from the one leto knows',
    );
    await expect(aside(page)).toContainText('ssh-keygen -R build.lan');
    await expect(aside(page).getByRole('button', { name: /Trust/ })).toHaveCount(0);
    // Nothing is added, and the button is there to try again.
    await expect(page.getByRole('button', { name: 'Add build-box' })).toBeEnabled();
    expect(api.requests.some((r) => r.method === 'POST' && r.path === '/api/v1/servers')).toBe(
      false,
    );
  });

  test('counts down a 429 before the password can be tried again', async ({ page }) => {
    await fakeApi(page, {
      setup: {
        ...typed,
        hostKeys: { 'dev@build.lan': { known: 'yes' } },
        overrides: {
          'POST /api/v1/setup/ssh/install-key': () => ({
            status: 429,
            headers: { 'Retry-After': '2' },
            body: {
              error: 'Too many passwords were refused',
              title: 'Too many passwords were refused',
              status: 429,
              code: 'ssh.password-attempts',
            },
          }),
        },
      },
    });
    await page.goto('/add/server');
    await fill(page);
    await page.getByRole('radio', { name: 'Password' }).click();
    await page.getByRole('button', { name: 'Add build-box' }).click();
    const password = aside(page).getByLabel('Password for dev@build.lan');
    await password.fill('guess');
    await aside(page).getByRole('button', { name: 'Sign in' }).click();
    await expect(aside(page)).toContainText(
      /Too many refused passwords for dev@build\.lan\. Try again in 0:0[12]\./,
    );
    await expect(password).toHaveValue('');
    const signIn = aside(page).getByRole('button', { name: /Sign in|Try again/ });
    await expect(signIn).toBeDisabled();
    await expect(signIn).toBeEnabled({ timeout: 5000 });
  });

  test('a password typed and not sent never comes back for another try', async ({ page }) => {
    const api = await fakeApi(page, {
      setup: { ...typed, hostKeys: { 'dev@build.lan': { known: 'yes' } } },
    });
    await page.goto('/add/server');
    await fill(page);
    await page.getByRole('radio', { name: 'Password' }).click();
    await page.getByRole('button', { name: 'Add build-box' }).click();
    const password = aside(page).getByLabel('Password for dev@build.lan');
    await password.fill('unsent secret');

    // Another host starts over: the field is empty when the password step comes back.
    await field(page, 'Host').fill('other.lan');
    await expect(password).toBeHidden();
    await field(page, 'Host').fill('build.lan');
    await page.getByRole('button', { name: 'Add build-box' }).click();
    await expect(password).toHaveValue('');

    // Choosing the key instead: the same.
    await password.fill('wrong guess');
    await aside(page).getByRole('button', { name: 'Sign in' }).click();
    await expect(aside(page)).toContainText('dev@build.lan refused that password');
    await password.fill('unsent again');
    await aside(page).getByRole('button', { name: 'Use a key on leto' }).click();
    await expect(aside(page)).toContainText("dev@build.lan didn't take leto's key");
    await expect(password).toBeHidden();
    await aside(page)
      .getByRole('button', { name: 'Sign in with a password once to install it' })
      .click();
    await expect(password).toBeVisible();
    await expect(password).toHaveValue('');
    neverShows(api, 'unsent secret');
    neverShows(api, 'unsent again');
  });

  test('a rate-limited check says when to try again, and Add waits', async ({ page }) => {
    await fakeApi(page, {
      setup: {
        overrides: {
          'POST /api/v1/setup/ssh/host-key': () => ({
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
      },
    });
    await page.goto('/add/server');
    await fill(page);
    const add = page.getByRole('button', { name: 'Add build-box' });
    await add.click();
    await expect(aside(page)).toContainText('Too many requests from this device');
    await expect(aside(page)).toContainText(/Try again in 0:0[12]\./);
    await expect(add).toBeDisabled();
    await expect(add).toBeEnabled({ timeout: 5000 });
    await expect(aside(page)).not.toContainText('Try again in');
  });

  test('a rate-limited add says when to try again, and Add waits', async ({ page }) => {
    const api = await fakeApi(page, {
      setup: { hostKeys: { 'dev@build.lan': { known: 'yes' } } },
    });
    api.on('POST /api/v1/servers', () => ({
      status: 429,
      headers: { 'Retry-After': '2' },
      body: {
        error: 'Too many requests',
        title: 'Too many requests from this device',
        status: 429,
        code: 'setup.rate-limited',
      },
    }));
    await page.goto('/add/server');
    await fill(page);
    const add = page.getByRole('button', { name: 'Add build-box' });
    await add.click();
    await expect(aside(page)).toContainText('Signed in');
    const main = page.locator('main');
    await expect(main.locator('[data-problem="setup.rate-limited"]')).toContainText(
      'Too many requests from this device',
    );
    await expect(main).toContainText(/Try again in 0:0[12]\./);
    await expect(add).toBeDisabled();
    await expect(add).toBeEnabled({ timeout: 5000 });
    expect(api.requests.filter((r) => r.path === '/api/v1/servers')).toHaveLength(1);
  });

  test('Cancel while connecting drops the pending add, and Add works on a fresh tap', async ({
    page,
  }) => {
    const api = await fakeApi(page, {
      setup: { hostKeys: { 'dev@build.lan': { known: 'yes' } } },
    });
    // Hold the check until released.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let hold = true;
    await page.route('**/api/v1/setup/ssh/check', async (route) => {
      if (hold) await held;
      return route.fallback();
    });
    await page.goto('/add/server');
    await fill(page);
    const add = primary(page, sizes[0].viewport.width);
    await add.click();
    await expect(add).toHaveText('Connecting…');
    await page.getByRole('link', { name: 'Cancel' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Discard this?');
    release();
    hold = false;
    await expect(aside(page)).not.toContainText('Signed in');
    await page.waitForTimeout(300);
    expect(api.requests.some((r) => r.method === 'POST' && r.path === '/api/v1/servers')).toBe(
      false,
    );
    await expect(page).toHaveURL(/\/add\/server$/);

    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(add).toHaveText('Add build-box');
    await expect(add).toBeEnabled();
    expect(api.requests.some((r) => r.method === 'POST' && r.path === '/api/v1/servers')).toBe(
      false,
    );
    await add.click();
    await expect(page).toHaveURL(/\/#machine-build-box$/);
    expect(
      api.requests.filter((r) => r.method === 'POST' && r.path === '/api/v1/servers'),
    ).toHaveLength(1);
  });

  test('a host reached through another never offers a password', async ({ page }) => {
    await fakeApi(page, {
      setup: { hostKeys: { 'dev@build.lan': { direct: false } } },
    });
    await page.goto('/add/server');
    await fill(page);
    const release = await holdAdd(page);
    await page.getByRole('button', { name: 'Add build-box' }).click();
    await expect(aside(page)).toContainText(
      "build.lan is reached through another host, so leto's ssh checks its key",
    );
    await expect(aside(page)).toContainText('Signed in');
    await expect(page.getByRole('radio', { name: 'Password' })).toBeDisabled();
    await expect(page.locator('main')).toContainText('Password needs a direct connection');
    release();
  });

  test('changing the host starts the aside over, and Add checks the new place', async ({
    page,
  }) => {
    // The name is taken, so the add is refused after the check signed in.
    const api = await fakeApi(page, {
      setup: {
        servers: [{ name: 'build-box', sshHost: 'other.lan' }],
        hostKeys: { 'dev@build.lan': { known: 'yes' } },
      },
    });
    await page.goto('/add/server');
    await fill(page);
    const add = page.getByRole('button', { name: 'Add build-box' });
    await add.click();
    await expect(aside(page)).toContainText('Signed in');
    await expect(page.locator('[data-problem="setup.name-taken"]')).toBeVisible();
    const checks = () => api.requests.filter((r) => r.path === '/api/v1/setup/ssh/check').length;
    expect(checks()).toBe(1);

    // The same place is not checked again.
    await add.click();
    await expect(page.locator('[data-problem="setup.name-taken"]')).toBeVisible();
    expect(checks()).toBe(1);

    await field(page, 'Port').fill('2222');
    await expect(aside(page)).not.toContainText('Signed in');
    await expect(add).toBeEnabled();
    await add.click();
    await aside(page).getByRole('button', { name: 'Trust this key' }).click();
    await expect(aside(page)).toContainText('Signed in');
    expect(checks()).toBe(2);
  });

  test('a name that is taken shows at Name', async ({ page }) => {
    await fakeApi(page, {
      state: {
        servers: { 'build-box': { health: {} as never, status: 'connected', message: '' } },
      },
      setup: {
        servers: [{ name: 'build-box', sshHost: 'other.lan' }],
        hostKeys: { 'dev@build.lan': { known: 'yes' } },
      },
    });
    await page.goto('/add/server');
    await fill(page);
    await page.getByRole('button', { name: 'Add build-box' }).click();
    const problem = page.locator('[data-problem="setup.name-taken"]');
    await expect(problem).toContainText('build-box is already added.');
    await expect(problem).toHaveAttribute('data-field', 'name');
    await expect(problem.getByRole('link', { name: 'build-box' })).toHaveAttribute(
      'href',
      '/#machine-build-box',
    );
    await expect(page).toHaveURL(/\/add\/server$/);
  });

  test('the reserved name local shows the core’s title, with no link', async ({ page }) => {
    await fakeApi(page, { setup: { hostKeys: { 'dev@build.lan': { known: 'yes' } } } });
    await page.goto('/add/server');
    await field(page, 'Name').fill('local');
    await field(page, 'Host').fill('build.lan');
    await field(page, 'User').fill('dev');
    await page.getByRole('button', { name: 'Add local' }).click();
    const problem = page.locator('[data-problem="setup.name-taken"]');
    await expect(problem).toContainText('A server called local already exists');
    await expect(problem.getByRole('link')).toHaveCount(0);
  });

  test('every write waits for the connection, and says why', async ({ page }) => {
    await fakeApi(page, { open: false, setup: { sshHosts: [buildBox] } });
    await page.goto('/add/server');
    await page
      .getByRole('group', { name: 'From the SSH config on leto' })
      .getByRole('button', { name: /^build-box/ })
      .click();
    const add = primary(page, 1194);
    await expect(add).toBeDisabled();
    await expect(add).toHaveAttribute('aria-describedby', 'connection-reason');
    await expect(page.locator('#connection-reason')).toContainText('Connecting to leto.');
  });

  test('Cancel asks first on a form with changes: keep editing stays, discard leaves', async ({
    page,
  }) => {
    await fakeApi(page);
    await page.goto('/add/server');
    await field(page, 'Name').fill('build-box');
    const dialog = page.getByRole('dialog');
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(dialog).toContainText('Discard this?');
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/add\/server$/);
    await expect(field(page, 'Name')).toHaveValue('build-box');

    await page.getByRole('link', { name: 'Cancel' }).click();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
    await expect(dialog).toBeHidden();
  });

  test('the empty overview and the sidebar open the form', async ({ page }) => {
    await fakeApi(page, { state: { projects: {}, sites: {} } });
    await page.goto('/');
    await page.locator('main').getByRole('link', { name: 'Add a server' }).click();
    await expect(page).toHaveURL(/\/add\/server$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a server');
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/$/);
    await page
      .getByRole('navigation', { name: 'Nearhost' })
      .getByRole('link', { name: 'Add a server' })
      .click();
    await expect(page).toHaveURL(/\/add\/server$/);
  });
});

// Editing and removing a server: build-box, which serves api and worker.
const editing = (sshHost = 'dev@build.lan') => ({
  state: {
    projects: { api: project('running'), worker: project('running') },
    sites: {
      api: { server: 'build-box', routes: [] },
      worker: { server: 'build-box', routes: [] },
    },
    servers: {
      'build-box': { health: {} as never, status: 'connected' as const, message: '' },
    },
  },
  setup: {
    servers: [{ name: 'build-box', sshHost }],
    projects: [
      { name: 'api', server: 'build-box', path: '/srv/api' },
      { name: 'worker', server: 'build-box', path: '/srv/worker' },
    ],
    sshHosts: [{ alias: 'build-box', host: 'build.lan', user: 'dev', port: 22 }],
    hostKeys: {
      'dev@build.lan': { known: 'yes' as const },
      'dev@other.lan': { known: 'yes' as const },
      'build-box': { known: 'yes' as const, host: 'build.lan' },
    },
  },
});

for (const size of sizes) {
  for (const scheme of schemes) {
    test.describe(`edit a server, ${size.name}, ${scheme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: scheme });
      const width = size.viewport.width;

      test('renames a server with two projects, and the overview groups them under it', async ({
        page,
      }) => {
        const api = await fakeApi(page, editing());
        await page.goto('/servers/build-box/edit');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit build-box');
        await expect(field(page, 'Name')).toHaveValue('build-box');
        await expect(field(page, 'Host')).toHaveValue('build.lan');
        await expect(field(page, 'User')).toHaveValue('dev');
        await expect(field(page, 'Port')).toHaveValue('22');
        await expect(page.locator('main')).not.toContainText('move with it');

        await field(page, 'Name').fill('ci-box');
        await expect(page.locator('main')).toContainText('Its 2 projects move with it.');
        // The place is unchanged, so Save needs no sign-in.
        const save = primary(page, width);
        await expect(save).toHaveText('Save');
        await expect(save).toBeEnabled();
        await save.click();

        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
        await expect(page.getByRole('heading', { level: 2, name: 'ci-box' })).toBeVisible();
        await expect(page.getByRole('heading', { level: 2, name: 'build-box' })).toBeHidden();
        const puts = api.requests.filter((r) => r.method === 'PUT');
        expect(puts).toHaveLength(1);
        expect(puts[0].path).toBe('/api/v1/servers/build-box');
        expect(puts[0].body).toEqual({ name: 'ci-box', sshHost: 'dev@build.lan' });
        // A rename alone sends no SSH check.
        expect(api.requests.filter((r) => r.path.startsWith('/api/v1/setup/ssh/'))).toEqual([]);
      });

      test('removes a server after the dialog names its projects', async ({ page }) => {
        const api = await fakeApi(page, editing());
        await page.goto('/servers/build-box/edit');
        const remove = page.getByRole('button', { name: 'Remove build-box' });
        await expect(remove).toBeVisible();
        await remove.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('Remove build-box?');
        await expect(dialog).toContainText(
          'Nearhost stops serving its projects and forgets them: api, worker.',
        );
        await dialog.getByRole('button', { name: 'Keep it' }).click();
        await expect(dialog).toBeHidden();
        expect(api.requests.some((r) => r.method === 'DELETE')).toBe(false);

        await remove.click();
        await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
        await expect(page).toHaveURL(/\/$/);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
        expect(api.setup.servers).toEqual([]);
        const deletes = api.requests.filter((r) => r.method === 'DELETE');
        expect(deletes.map((r) => r.path)).toEqual(['/api/v1/servers/build-box']);
      });
    });
  }
}

test.describe('edit a server', () => {
  test('a changed host is checked first, then saved', async ({ page }) => {
    const api = await fakeApi(page, editing());
    await page.goto('/servers/build-box/edit');
    const save = primary(page, 1194);
    await expect(save).toBeEnabled();
    await field(page, 'Host').fill('other.lan');
    await expect(save).toBeEnabled();
    expect(api.requests.some((r) => r.method === 'PUT')).toBe(false);
    await save.click();
    await expect(page).toHaveURL(/\/#machine-build-box$/);
    expect(api.requests.filter((r) => r.path === '/api/v1/setup/ssh/check')).toHaveLength(1);
    const puts = api.requests.filter((r) => r.method === 'PUT');
    expect(puts.map((r) => r.body)).toEqual([{ name: 'build-box', sshHost: 'dev@other.lan' }]);
  });

  test('a server from the SSH config keeps it until Host, User or Port change', async ({
    page,
  }) => {
    const api = await fakeApi(page, editing('build-box'));
    await page.goto('/servers/build-box/edit');
    await expect(page.locator('main')).toContainText('From the SSH config: build-box');
    await field(page, 'Name').fill('ci-box');
    await primary(page, 1194).click();
    await expect(page).toHaveURL(/\/#machine-ci-box$/);
    const puts = api.requests.filter((r) => r.method === 'PUT');
    expect(puts.map((r) => r.body)).toEqual([{ name: 'ci-box', sshHost: 'build-box' }]);

    await page.goto('/servers/ci-box/edit');
    await field(page, 'User').fill('root');
    await expect(page.locator('main')).not.toContainText('From the SSH config');
    await expect(primary(page, 1194)).toBeEnabled();
    expect(api.requests.filter((r) => r.method === 'PUT')).toHaveLength(1);
  });

  test('a server with no projects says so when removing', async ({ page }) => {
    await fakeApi(page, {
      state: { projects: {}, sites: {} },
      setup: { servers: [{ name: 'spare', sshHost: 'dev@spare.lan' }] },
    });
    await page.goto('/servers/spare/edit');
    await page.getByRole('button', { name: 'Remove spare' }).click();
    await expect(page.getByRole('dialog')).toContainText('It has no projects.');
    await expect(page.locator('main')).not.toContainText('move with it');
  });

  test('the local machine and an unknown server are not found', async ({ page }) => {
    await fakeApi(page, editing());
    for (const name of ['local', 'nosuch']) {
      await page.goto(`/servers/${name}/edit`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
      await expect(page.getByRole('link', { name: 'Go to the overview' })).toBeVisible();
    }
  });

  test('writes wait while the connection is not live', async ({ page }) => {
    await fakeApi(page, { ...editing(), open: false });
    await page.goto('/servers/build-box/edit');
    await expect(page.getByRole('button', { name: 'Remove build-box' })).toBeDisabled();
    await expect(primary(page, 1194)).toBeDisabled();
  });

  test('Cancel asks first after a change', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/servers/build-box/edit');
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/servers/build-box/edit');
    await field(page, 'Name').fill('ci-box');
    await page.getByRole('link', { name: 'Cancel' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Discard this?');
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(field(page, 'Name')).toHaveValue('ci-box');
    await page.getByRole('link', { name: 'Cancel' }).click();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('a PUT whose answer is lost but landed counts as saved', async ({ page }) => {
    const api = await fakeApi(page, editing());
    await page.route('**/api/v1/servers/build-box', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      // The core saved the rename, then the connection dropped before the answer.
      api.setup.servers[0].name = 'ci-box';
      for (const p of api.setup.projects) p.server = 'ci-box';
      api.state.servers = { 'ci-box': api.state.servers!['build-box'] };
      for (const site of Object.values(api.state.sites ?? {})) site.server = 'ci-box';
      api.state.seq++;
      return route.abort('connectionreset');
    });
    await page.goto('/servers/build-box/edit');
    await field(page, 'Name').fill('ci-box');
    await primary(page, 1194).click();
    await expect(page).toHaveURL(/\/#machine-ci-box$/);
    await expect(page.getByRole('alert')).toBeHidden();
  });

  test('a DELETE whose answer is lost but landed counts as removed', async ({ page }) => {
    const api = await fakeApi(page, editing());
    await page.route('**/api/v1/servers/build-box', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      api.setup.servers.length = 0;
      api.setup.projects.length = 0;
      api.state.servers = {};
      api.state.projects = {};
      api.state.sites = {};
      api.state.seq++;
      return route.abort('connectionreset');
    });
    await page.goto('/servers/build-box/edit');
    await page.getByRole('button', { name: 'Remove build-box' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('a rate-limited remove says when to try again, and Remove waits', async ({ page }) => {
    const setup = editing().setup;
    await fakeApi(page, {
      ...editing(),
      setup: {
        ...setup,
        overrides: {
          'DELETE /api/v1/servers/build-box': () => ({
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
      },
    });
    await page.goto('/servers/build-box/edit');
    await page.getByRole('button', { name: 'Remove build-box' }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: 'Remove', exact: true });
    await confirm.click();
    await expect(dialog).toContainText(/Try again in 0:0\d\./);
    await expect(confirm).toBeDisabled();
    await expect(dialog).not.toContainText('Try again in');
    await expect(confirm).toBeEnabled();
  });

  test('a failed read of the server can be tried again', async ({ page }) => {
    let fail = true;
    await fakeApi(page, editing());
    await page.route('**/api/v1/setup/servers/build-box', (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'broke',
              title: 'The core broke',
              status: 500,
              code: 'x.broke',
            }),
          })
        : route.fallback(),
    );
    await page.goto('/servers/build-box/edit');
    await expect(page.getByText('The core broke')).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit build-box');
  });

  test('the overview links each server to its form', async ({ page }) => {
    await fakeApi(page, editing());
    await page.goto('/');
    await page.getByRole('link', { name: 'Edit build-box' }).click();
    await expect(page).toHaveURL(/\/servers\/build-box\/edit$/);
  });
});

test.describe('the whole-branch review fixes', () => {
  test.use({ viewport: sizes[0].viewport });

  const known: SetupOptions = { hostKeys: { 'dev@build.lan': { known: 'yes' } } };

  async function fillIn(page: Page) {
    await field(page, 'Name').fill('build-box');
    await field(page, 'Host').fill('build.lan');
    await field(page, 'User').fill('dev');
  }

  test('a POST whose answer is lost but landed goes to the server', async ({ page }) => {
    const api = await fakeApi(page, { setup: known });
    let adds = 0;
    await page.route('**/api/v1/servers', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      adds++;
      // The core added it, then the connection dropped before the answer.
      api.setup.servers.push({ name: 'build-box', sshHost: 'dev@build.lan' });
      api.state.servers = {
        'build-box': { health: {} as never, status: 'connected', message: '' },
      };
      api.state.seq++;
      return route.abort('connectionreset');
    });
    await page.goto('/add/server');
    await fillIn(page);
    await primary(page, sizes[0].viewport.width).click();
    await expect(page).toHaveURL(/\/#machine-build-box$/);
    expect(adds).toBe(1);
  });

  test('after a lost add, the next tap refused as taken is the add found in place', async ({
    page,
  }) => {
    const api = await fakeApi(page, { setup: known });
    let down = false;
    await page.route('**/api/v1/state', (route) =>
      down ? route.abort('connectionreset') : route.fallback(),
    );
    let first = true;
    await page.route('**/api/v1/servers', async (route) => {
      if (route.request().method() !== 'POST' || !first) return route.fallback();
      first = false;
      api.setup.servers.push({ name: 'build-box', sshHost: 'dev@build.lan' });
      api.state.servers = {
        'build-box': { health: {} as never, status: 'connected', message: '' },
      };
      down = true;
      return route.abort('connectionreset');
    });
    await page.goto('/add/server');
    await fillIn(page);
    const add = primary(page, sizes[0].viewport.width);
    await add.click();
    await expect(page.locator('#server-problem')).toContainText('No answer came back');
    down = false;
    const reads = () => api.requests.filter((r) => r.path === '/api/v1/state').length;
    const before = reads();
    await api.send(envelope(api.state.seq + 1, { kind: 'config' }));
    await expect.poll(reads).toBeGreaterThan(before);
    await page.waitForTimeout(200);
    await add.click();
    await expect(page).toHaveURL(/\/#machine-build-box$/);
    expect(api.setup.servers).toEqual([{ name: 'build-box', sshHost: 'dev@build.lan' }]);
  });

  test('Cancel goes back to the project form when the form came from there', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/add/server?then=project');
    await expect(page.getByRole('link', { name: 'Cancel' })).toHaveAttribute(
      'href',
      '/add/project',
    );
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/add\/project$/);
    await page.goto('/add/server');
    await expect(page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/');
  });

  test('a key with a passphrase where a key would be made only points at the ssh agent', async ({
    page,
  }) => {
    await fakeApi(page, {
      setup: {
        ...known,
        overrides: {
          'GET /api/v1/setup/key': () => ({
            status: 409,
            body: {
              error: 'Passphrase',
              title: 'The key has a passphrase',
              status: 409,
              code: 'setup.key-has-passphrase',
              data: { path: '/home/ecs/.ssh/id_ed25519' },
            },
          }),
        },
      },
    });
    await page.goto('/add/server');
    await field(page, 'Name').fill('build-box');
    await field(page, 'Host').fill('build.lan');
    await field(page, 'User').fill('dev');
    await page.getByRole('button', { name: 'Add build-box' }).click();
    await expect(aside(page)).toContainText(
      "/home/ecs/.ssh/id_ed25519 has a passphrase, which Nearhost can't type in the background. Add it to the ssh agent on leto, then try again.",
    );
    await expect(aside(page).getByRole('button', { name: 'Make a key on leto' })).toHaveCount(0);
  });
});

test.describe('a problem on a phone', () => {
  test.use({ viewport: { width: 390, height: 420 } });

  test('is scrolled into view and focused after a failed add', async ({ page }) => {
    await fakeApi(page, {
      state: {
        servers: { 'build-box': { health: {} as never, status: 'connected', message: '' } },
      },
      setup: {
        servers: [{ name: 'build-box', sshHost: 'other.lan' }],
        hostKeys: { 'dev@build.lan': { known: 'yes' } },
      },
    });
    await page.goto('/add/server');
    await field(page, 'Name').fill('build-box');
    await field(page, 'Host').fill('build.lan');
    await field(page, 'User').fill('dev');
    await expect(primary(page, 390)).toBeEnabled();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(field(page, 'Name')).not.toBeInViewport();
    await primary(page, 390).click();
    const problem = page.locator('#server-name-problem');
    await expect(problem).toContainText('build-box is already added.');
    await expect(problem).toBeInViewport();
    await expect(problem).toBeFocused();
  });
});
