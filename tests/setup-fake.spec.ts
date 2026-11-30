// The fake core's setup half answers as the core's setup routes do (see tests/fake-setup.ts).
import { expect, test, type Page } from './test.js';
import { envelope, fakeApi } from './fake-api.js';

async function call(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ([method, path, body]) => {
      const res = await fetch(`/api${path}`, {
        method,
        headers: { 'X-Nearhost-CSRF': 'token-1', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return {
        status: res.status,
        retryAfter: res.headers.get('Retry-After'),
        body: text ? (JSON.parse(text) as Record<string, any>) : undefined, // eslint-disable-line @typescript-eslint/no-explicit-any
      };
    },
    [method, path, body] as const,
  );
}

const hosts = {
  servers: [{ name: 'build-box', sshHost: 'dev@build.lan' }],
  sshHosts: [
    { alias: 'nas', host: 'nas.lan', user: 'admin', port: 22 },
    { alias: 'dev@build.lan', host: 'build.lan', user: 'dev', port: 22 },
  ],
  needsPassword: ['nas'],
  folders: {
    local: { '/home/ecs': ['shop', 'blog'], '/home/ecs/shop': [] },
    'build-box': { '': ['api'] },
  },
};

test('the setup fake lists hosts, folders and names from what it is given', async ({ page }) => {
  await fakeApi(page, { setup: hosts });
  await page.goto('/');
  const list = await call(page, 'GET', '/v1/setup/ssh-hosts');
  expect(list.body?.hosts.map((h: { alias: string }) => h.alias)).toEqual(['nas']);
  const home = await call(page, 'GET', '/v1/setup/folders?server=local');
  expect(home.body).toMatchObject({ path: '/home/ecs', folders: ['shop', 'blog'] });
  const outside = await call(page, 'GET', '/v1/setup/folders?server=local&path=/etc');
  expect(outside.body?.code).toBe('setup.folder-outside-home');
  const missing = await call(page, 'GET', '/v1/setup/folders?server=local&path=/home/ecs/nope');
  expect(missing.status).toBe(404);
});

test('a save updates the state, sends a config envelope and refuses a name that is taken', async ({
  page,
}) => {
  const api = await fakeApi(page, { setup: hosts });
  await page.goto('/');
  await api.open();
  const body = {
    name: 'shop',
    server: 'local',
    path: '/home/ecs/shop',
    alias: '',
    enabled: true,
    routes: [{ port: 3000, role: 'web', hosts: [] }],
    approve: null,
  };
  const saved = await call(page, 'POST', '/v1/projects', body);
  expect(saved.status).toBe(201);
  expect(api.state.projects).toHaveProperty('shop');
  expect(api.setup.projects.map((p) => p.name)).toEqual(['shop']);
  expect((await call(page, 'POST', '/v1/projects', body)).body?.code).toBe('setup.name-taken');
  const names = await call(page, 'POST', '/v1/setup/names', { name: 'shop', alias: '' });
  expect(names.body?.name.code).toBe('setup.name-taken');
  await api.send(envelope(api.state.seq + 1, { kind: 'config' }));
});

test('an .nearhostrc that needs approval is refused until its keys are sent', async ({ page }) => {
  await fakeApi(page, {
    setup: {
      ...hosts,
      draft: () => ({
        needsApproval: [
          { key: 'host:mail.shop.test', kind: 'host', host: 'mail.shop.test', text: 'x' },
        ],
      }),
    },
  });
  await page.goto('/');
  const body = {
    name: 'shop',
    server: 'local',
    path: '/home/ecs/shop',
    alias: '',
    enabled: true,
    routes: [],
  };
  const refused = await call(page, 'POST', '/v1/projects', { ...body, approve: null });
  expect(refused.status).toBe(409);
  expect(refused.body?.data.approvals).toHaveLength(1);
  const saved = await call(page, 'POST', '/v1/projects', {
    ...body,
    approve: ['host:mail.shop.test'],
  });
  expect(saved.status).toBe(201);
});

test('signing in with a password installs the key, counts refusals and never records the password', async ({
  page,
}) => {
  const api = await fakeApi(page, { setup: { ...hosts, password: 'right one' } });
  await page.goto('/');
  const key = await call(page, 'POST', '/v1/setup/ssh/host-key', { sshHost: 'nas' });
  expect(key.body).toMatchObject({ known: 'no', direct: true });
  expect((await call(page, 'POST', '/v1/setup/ssh/check', { sshHost: 'nas' })).body?.code).toBe(
    'ssh.host-key-unknown',
  );
  const trust = { sshHost: 'nas', fingerprint: key.body?.fingerprint };
  expect((await call(page, 'POST', '/v1/setup/ssh/trust', trust)).status).toBe(204);
  expect((await call(page, 'POST', '/v1/setup/ssh/check', { sshHost: 'nas' })).body?.code).toBe(
    'ssh.auth-failed',
  );
  const install = (password: string) =>
    call(page, 'POST', '/v1/setup/ssh/install-key', { ...trust, password });
  const wrong = await install('wrong');
  expect(wrong.status).toBe(401);
  expect(wrong.body?.data.attemptsLeft).toBe(2);
  expect((await install('wrong')).body?.data.attemptsLeft).toBe(1);
  expect((await install('wrong')).body?.data.attemptsLeft).toBe(0);
  const limited = await install('right one');
  expect(limited.status).toBe(429);
  expect(limited.retryAfter).toBe('30');
  expect(JSON.stringify(api.requests)).not.toMatch(/right one|wrong/);
  expect(api.requests.filter((r) => r.path.endsWith('/install-key')).map((r) => r.body)).toEqual(
    Array(4).fill({ ...trust, password: '•' }),
  );
});

test('a host key that changed is never trusted, and one that cannot be reached directly says so', async ({
  page,
}) => {
  await fakeApi(page, {
    setup: {
      ...hosts,
      hostKeys: { 'dev@build.lan': { known: 'changed' }, jump: { direct: false } },
    },
  });
  await page.goto('/');
  const shown = await call(page, 'POST', '/v1/setup/ssh/host-key', { sshHost: 'dev@build.lan' });
  const trust = await call(page, 'POST', '/v1/setup/ssh/trust', {
    sshHost: 'dev@build.lan',
    fingerprint: shown.body?.fingerprint,
  });
  expect(trust.body?.code).toBe('ssh.host-key-changed');
  const jump = await call(page, 'POST', '/v1/setup/ssh/host-key', { sshHost: 'jump' });
  expect(jump.body).toMatchObject({ direct: false, fingerprint: '', known: 'no' });
  const jumpTrust = await call(page, 'POST', '/v1/setup/ssh/trust', {
    sshHost: 'jump',
    fingerprint: '',
  });
  expect(jumpTrust.body?.code).toBe('setup.needs-direct');
});

test('servers are added, renamed with their projects, and removed; local stays', async ({
  page,
}) => {
  const api = await fakeApi(page, { setup: hosts });
  await page.goto('/');
  expect((await call(page, 'POST', '/v1/servers', { name: 'nas', sshHost: 'nas' })).status).toBe(
    201,
  );
  expect(
    (await call(page, 'POST', '/v1/servers', { name: 'nas', sshHost: 'nas' })).body?.code,
  ).toBe('setup.name-taken');
  await call(page, 'POST', '/v1/projects', {
    name: 'api',
    server: 'nas',
    path: '/srv/api',
    alias: '',
    enabled: true,
    routes: [],
    approve: null,
  });
  const renamed = await call(page, 'PUT', '/v1/servers/nas', { name: 'storage', sshHost: 'nas' });
  expect(renamed.body?.projects).toEqual(['api']);
  expect(api.setup.projects[0].server).toBe('storage');
  expect((await call(page, 'DELETE', '/v1/servers/local')).body?.code).toBe('setup.local-server');
  expect((await call(page, 'DELETE', '/v1/servers/storage')).status).toBe(204);
  expect(api.setup.projects).toEqual([]);
});

test('a per-route override answers over the setup core', async ({ page }) => {
  await fakeApi(page, {
    setup: {
      ...hosts,
      overrides: {
        'POST /api/v1/setup/ssh/check': () => ({
          status: 429,
          body: { error: 'Slow down', title: 'Slow down', status: 429, code: 'setup.rate-limited' },
          headers: { 'Retry-After': '5' },
        }),
      },
    },
  });
  await page.goto('/');
  const limited = await call(page, 'POST', '/v1/setup/ssh/check', { sshHost: 'nas' });
  expect(limited.status).toBe(429);
  expect(limited.retryAfter).toBe('5');
});

test('an override for install-key gets the real password and the record holds the bullet', async ({
  page,
}) => {
  let seen: unknown;
  const api = await fakeApi(page, {
    setup: {
      ...hosts,
      overrides: {
        'POST /api/v1/setup/ssh/install-key': (request) => {
          seen = (request.body as { password?: string }).password;
          return { status: 429, body: { error: 'x', title: 'x', status: 429 } };
        },
      },
    },
  });
  await page.goto('/');
  await call(page, 'POST', '/v1/setup/ssh/install-key', {
    sshHost: 'nas',
    fingerprint: 'f',
    password: 'secret-pw',
  });
  expect(seen).toBe('secret-pw');
  expect(JSON.stringify(api.requests)).not.toContain('secret-pw');
  const install = api.requests.find(
    (r) => r.method === 'POST' && r.path === '/api/v1/setup/ssh/install-key',
  );
  expect(install?.body).toMatchObject({ password: '•' });
});
