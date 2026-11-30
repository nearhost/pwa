// The setup half of the fake core: an in-memory core that answers every setup route in the
// schema (/v1/setup/*, /v1/servers, /v1/projects) from what a test gives it, as the core's
// internal/setup does. A save updates the fake's state and sends a config envelope on the stream.
// See the README's "End-to-end tests and the fake API".
import { envelope } from '../src/lib/api/testing.js';
import { splitSSHHost } from '../src/lib/setup/ssh-host.js';
import type {
  Draft,
  Envelope,
  HostKey,
  SSHHost,
  SSHKey,
  ServerSetup,
  SetupRoute,
  State,
} from '../src/lib/api/types.js';

export interface SetupServerRecord {
  name: string;
  sshHost: string;
}

export interface SetupProjectRecord {
  name: string;
  server: string;
  path: string;
  alias?: string;
  enabled?: boolean;
  routes?: SetupRoute[];
}

type Answer = { status?: number; body?: unknown; headers?: Record<string, string> };
type Request = { method: string; path: string; body: unknown };
type Handler = (request: Request) => Answer | Promise<Answer>;

export interface SetupOptions {
  /** The servers saved in the config, besides `local`. */
  servers?: SetupServerRecord[];
  /** The projects saved in the config. */
  projects?: SetupProjectRecord[];
  /** The hosts in the core machine's SSH config, as `ssh -G` resolves them. */
  sshHosts?: SSHHost[];
  /** The core machine's home folder (default /home/ecs). */
  home?: string;
  /** Each server's home folder, by name, which its home listing answers with (default `~`). */
  homes?: Record<string, string>;
  /**
   * The folders in each folder, by server (`local` for the core's machine) and then by absolute
   * path. A folder not listed is not there (404).
   */
  folders?: Record<string, Record<string, string[]>>;
  /** What detecting the folder `path` on `server` finds, merged over a plain web project. */
  draft?: (server: string, path: string) => Partial<Draft>;
  /** The key each SSH host shows, merged over an unknown key. */
  hostKeys?: Record<string, Partial<HostKey>>;
  /** The key the core machine offers (merged over an existing one), or null for none. */
  key?: Partial<SSHKey> | null;
  /** The password that works for a host asking for one. */
  password?: string;
  /** SSH hosts that refuse the core's key until a password installs it. */
  needsPassword?: string[];
  /**
   * How long after a save its config envelope is sent, in milliseconds (default at once, before
   * the save is answered): the app's state then has the save only that much later.
   */
  configDelay?: number;
  /** Answers `METHOD /api/v1/...` over the above, as `api.on` does. */
  overrides?: Record<string, Handler>;
}

/** What a test can read and change of the fake's setup core. */
export interface FakeSetup {
  servers: SetupServerRecord[];
  projects: SetupProjectRecord[];
  /** The SSH hosts whose key was trusted, by the trust route. */
  trusted: Set<string>;
  /** The hosts that hold the core's key now. */
  keyed: Set<string>;
  /** Passwords refused so far, per account. */
  refused: Map<string, number>;
}

interface Api {
  state: State;
  send(...envelopes: Envelope[]): Promise<void>;
}

const problem = (
  status: number,
  code: string,
  title: string,
  extra: Record<string, unknown> = {},
) => ({
  status,
  body: { error: title, title, status, code, ...extra },
});

export function createSetup(opts: SetupOptions, api: Api) {
  const home = opts.home ?? '/home/ecs';
  const password = opts.password ?? 'correct horse';
  const fake: FakeSetup = {
    servers: structuredClone(opts.servers ?? []),
    projects: structuredClone(opts.projects ?? []),
    trusted: new Set(),
    keyed: new Set(),
    refused: new Map(),
  };
  for (const [host, key] of Object.entries(opts.hostKeys ?? {})) {
    if (key.known === 'yes') fake.trusted.add(host);
  }
  const needsPassword = new Set(opts.needsPassword ?? []);
  let key: SSHKey | null =
    opts.key === null
      ? null
      : {
          path: `${home}/.ssh/id_ed25519`,
          publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFake nearhost@leto',
          fingerprint: 'SHA256:fakekeyfingerprint',
          exists: true,
          ...opts.key,
        };

  // A folder as the core reads it: '' and ~ are home, ~/x under it.
  const homeOf = (server: string) => (server === 'local' ? home : (opts.homes?.[server] ?? '~'));
  const folderOf = (server: string, path: string) => {
    const h = homeOf(server);
    if (path === '' || path === '~') return h;
    return path.startsWith('~/') ? h + path.slice(1) : path;
  };
  // On the core's machine only folders in the home folder can be listed or added.
  const outsideHome = (server: string, at: string) =>
    server === 'local' && at !== home && !at.startsWith(home + '/');

  const sshHostOfServer = (name: string) => fake.servers.find((s) => s.name === name)?.sshHost;
  const hostKey = (sshHost: string): HostKey => {
    const { host, port } = splitSSHHost(sshHost);
    const given = opts.hostKeys?.[sshHost];
    const base: HostKey = {
      host: host || sshHost,
      port: port === '' ? 22 : port,
      fingerprint: 'SHA256:fakehostkeyfingerprint',
      keyType: 'ssh-ed25519',
      known: 'no',
      direct: true,
      ...given,
    };
    if (base.direct && base.known === 'no' && fake.trusted.has(sshHost)) base.known = 'yes';
    if (!base.direct) {
      base.fingerprint = '';
      base.known = 'no';
    }
    return base;
  };

  // What logging in to sshHost as the core does comes to: a refusal, or undefined for success.
  function login(sshHost: string): Answer | undefined {
    const shown = hostKey(sshHost);
    if (shown.direct) {
      if (shown.known === 'changed') {
        return problem(409, 'ssh.host-key-changed', 'The host key has changed');
      }
      if (shown.known === 'no') {
        return problem(409, 'ssh.host-key-unknown', 'The host key is not known yet');
      }
    }
    if (needsPassword.has(sshHost) && !fake.keyed.has(sshHost)) {
      return problem(403, 'ssh.auth-failed', 'The server refused the key');
    }
    return undefined;
  }

  const detectDraft = (server: string, path: string): Draft => ({
    name: path.split('/').filter(Boolean).at(-1) ?? 'project',
    alias: '',
    path,
    routes: [{ port: 3000, role: 'web', hosts: [] }],
    suggestedPresets: [],
    nearhostrc: { found: false },
    needsApproval: [],
    advice: [],
    notes: [],
    registryQuestion: false,
    ...opts.draft?.(server, path),
  });

  const takenBy = (name: string, alias: string, editing?: string) =>
    fake.projects.find(
      (p) =>
        p.name !== editing &&
        (p.name === name || (alias !== '' && p.alias?.toLowerCase() === alias.toLowerCase())),
    );

  async function changed() {
    const status = (name: string, enabled: boolean) => ({
      State: (enabled ? 'running' : 'stopped') as 'running' | 'stopped',
      Message: '',
      Alias: '',
      WebLocalPort: 0,
      WebLocalPorts: null,
      Notice: '',
      Waiting: '',
      ...api.state.projects?.[name],
    });
    api.state.projects = Object.fromEntries(
      fake.projects.map((p) => [p.name, status(p.name, p.enabled ?? true)]),
    );
    api.state.sites = Object.fromEntries(
      fake.projects.map((p) => [
        p.name,
        {
          ...(p.server !== 'local' ? { server: p.server } : {}),
          // One per web route, as the core's: the primary at the alias, the others at a host each.
          routes: (p.routes ?? [])
            .filter((r) => r.role === 'web')
            .map((r, i) => {
              const host =
                i === 0
                  ? p.alias || `${p.name}.test`
                  : (r.hosts?.[0] ?? `${r.label || r.port}.${p.name}.test`);
              return { host, port: r.port, url: `https://${host}` };
            }),
        },
      ]),
    );
    const known = api.state.servers ?? {};
    api.state.servers = Object.fromEntries(
      fake.servers.map((s) => [
        s.name,
        known[s.name] ?? { health: {} as never, status: 'connected' as const, message: '' },
      ]),
    );
    // With no stream open yet nobody is listening: the next read of the state has the change.
    const tell = () =>
      api.send(envelope(api.state.seq + 1, { kind: 'config' })).catch(() => {
        api.state.seq++;
      });
    if (opts.configDelay) setTimeout(() => void tell(), opts.configDelay);
    else await tell();
  }

  const serverSetup = (s: SetupServerRecord): ServerSetup => {
    // `ssh -G` resolves an alias of the SSH config to the host, user and port it names.
    const configured = (opts.sshHosts ?? []).find((h) => h.alias === s.sshHost);
    if (configured) {
      return {
        name: s.name,
        sshHost: s.sshHost,
        host: configured.host,
        user: configured.user,
        port: configured.port,
        projects: fake.projects.filter((p) => p.server === s.name).map((p) => p.name),
      };
    }
    const parts = splitSSHHost(s.sshHost);
    return {
      name: s.name,
      sshHost: s.sshHost,
      host: parts.host,
      user: parts.user,
      port: parts.port === '' ? 0 : parts.port,
      projects: fake.projects.filter((p) => p.server === s.name).map((p) => p.name),
    };
  };

  const projectSetup = (p: SetupProjectRecord) => ({
    name: p.name,
    server: p.server,
    path: p.path,
    alias: p.alias ?? '',
    enabled: p.enabled ?? true,
    routes: p.routes ?? [],
  });

  type Body = Record<string, unknown>;

  async function saveProject(body: Body, editing?: string): Promise<Answer> {
    const name = String(body.name ?? '').trim();
    const alias = String(body.alias ?? '').trim();
    const server = String(body.server ?? '');
    const path = String(body.path ?? '');
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) {
      return problem(422, 'setup.invalid', `“${name}” is not a name a project can have`);
    }
    if (takenBy(name, alias, editing)) {
      return problem(409, 'setup.name-taken', `A project called ${name} already exists`);
    }
    const current = editing ? fake.projects.find((p) => p.name === editing) : undefined;
    if (editing && !current)
      return problem(404, 'control.not-found', `There is no project ${editing}`);
    if (current && current.server !== server) {
      return problem(422, 'setup.invalid', 'A project stays on its server');
    }
    if (server !== 'local' && !sshHostOfServer(server)) {
      return problem(404, 'control.not-found', `There is no server ${server}`);
    }
    const needs = detectDraft(server, path).needsApproval ?? [];
    const approved = new Set((body.approve as string[] | null) ?? []);
    const missing = needs.filter((item) => !approved.has(item.key));
    if (missing.length > 0) {
      return problem(409, 'setup.needs-approval', 'The .nearhostrc asks for something new', {
        data: { approvals: missing },
      });
    }
    const record: SetupProjectRecord = {
      name,
      server,
      path,
      alias,
      enabled: current?.enabled ?? true,
      routes: (body.routes as SetupRoute[] | null) ?? [],
    };
    if (current) Object.assign(current, record);
    else fake.projects.push(record);
    // The core accepts the agent's proposal in the same save: the request ends.
    if (typeof body.proposal === 'string') {
      api.state.approvals = (api.state.approvals ?? []).filter((a) => a.id !== body.proposal);
    }
    if (current && current.name !== name) {
      // A rename starts the status over under the new name.
      delete api.state.projects?.[editing!];
    }
    await changed();
    return { status: current ? 200 : 201, body: projectSetup(record) };
  }

  async function handle(request: Request, url: URL): Promise<Answer | undefined> {
    const route = `${request.method} ${url.pathname.replace(/^\/api/, '')}`;
    const body = (request.body ?? {}) as Body;
    const segments = url.pathname.split('/');
    const last = decodeURIComponent(segments.at(-1) ?? '');
    switch (true) {
      case route === 'GET /v1/setup/ssh-hosts': {
        const used = new Set(fake.servers.map((s) => s.sshHost));
        const hosts = (opts.sshHosts ?? []).filter((h) => !used.has(h.alias));
        return { body: { hosts: hosts.length > 0 ? hosts : null } };
      }
      case route.startsWith('GET /v1/setup/servers/'): {
        const server = fake.servers.find((s) => s.name === last);
        return server
          ? { body: serverSetup(server) }
          : problem(404, 'control.not-found', `There is no server ${last}`);
      }
      case route.startsWith('GET /v1/setup/projects/'): {
        const project = fake.projects.find((p) => p.name === last);
        return project
          ? { body: projectSetup(project) }
          : problem(404, 'control.not-found', `There is no project ${last}`);
      }
      case route === 'POST /v1/setup/ssh/host-key':
        return { body: hostKey(String(body.sshHost)) };
      case route === 'POST /v1/setup/ssh/trust': {
        const sshHost = String(body.sshHost);
        const shown = hostKey(sshHost);
        if (!shown.direct) {
          return problem(409, 'setup.needs-direct', 'This host cannot be reached directly');
        }
        if (shown.known === 'changed') {
          return problem(409, 'ssh.host-key-changed', 'The host key has changed');
        }
        if (shown.fingerprint !== body.fingerprint) {
          return problem(409, 'setup.fingerprint-moved', 'The host now shows another key');
        }
        fake.trusted.add(sshHost);
        return { status: 204 };
      }
      case route === 'POST /v1/setup/ssh/check':
        return login(String(body.sshHost)) ?? { body: { ok: true } };
      case route === 'POST /v1/setup/ssh/install-key': {
        const sshHost = String(body.sshHost);
        // The recorded copy of this request is redacted in fake-api.ts; this one is the real one.
        const given = body.password;
        const shown = hostKey(sshHost);
        if (!shown.direct) {
          return problem(409, 'setup.needs-direct', 'This host cannot be reached directly');
        }
        if (shown.known !== 'yes') {
          return problem(409, 'ssh.host-key-unknown', 'The host key is not known yet');
        }
        const account = splitSSHHost(sshHost).user + '@' + shown.host;
        const refused = fake.refused.get(account) ?? 0;
        if (refused >= 3) {
          return {
            ...problem(429, 'ssh.password-attempts', 'Too many passwords were refused'),
            headers: { 'Retry-After': '30' },
          };
        }
        if (given !== password) {
          fake.refused.set(account, refused + 1);
          return problem(401, 'ssh.password-refused', 'The server refused the password', {
            data: { attemptsLeft: 2 - refused },
          });
        }
        fake.keyed.add(sshHost);
        return login(sshHost) ?? { body: { ok: true } };
      }
      case route === 'GET /v1/setup/key':
        return key
          ? { body: key }
          : {
              body: {
                path: `${home}/.ssh/id_ed25519`,
                publicKey: '',
                fingerprint: '',
                exists: false,
              },
            };
      case route === 'POST /v1/setup/key':
        if (key?.exists) return problem(409, 'setup.key-exists', 'There is a key already');
        key = {
          path: `${home}/.ssh/id_ed25519`,
          publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMade nearhost@leto',
          fingerprint: 'SHA256:madekeyfingerprint',
          exists: true,
        };
        return { status: 201, body: key };
      case route === 'GET /v1/setup/folders': {
        const server = url.searchParams.get('server') ?? '';
        const path = url.searchParams.get('path') ?? '';
        if (server !== 'local') {
          const sshHost = sshHostOfServer(server);
          if (!sshHost) return problem(404, 'control.not-found', `There is no server ${server}`);
          const refused = login(sshHost);
          if (refused) return refused;
        }
        const tree = opts.folders?.[server] ?? {};
        const at = folderOf(server, path);
        if (outsideHome(server, at)) {
          return problem(
            403,
            'setup.folder-outside-home',
            'That folder is outside your home folder',
          );
        }
        const atHome = path === '' || path === '~';
        const folders = tree[at] ?? (server !== 'local' && atHome ? tree[''] : undefined);
        if (!folders) return problem(404, 'control.not-found', `There is no folder ${at}`);
        const parent = at.slice(0, at.lastIndexOf('/')) || '/';
        return {
          body: {
            path: at,
            parent,
            folders: folders.length > 0 ? folders : null,
            truncated: false,
          },
        };
      }
      case route === 'POST /v1/setup/detect': {
        const server = String(body.server);
        if (server !== 'local') {
          const sshHost = sshHostOfServer(server);
          const refused = sshHost ? login(sshHost) : undefined;
          if (refused) return refused;
        }
        const at = folderOf(server, String(body.path));
        // The folder a project being edited already has stays editable, wherever it is.
        const saved = body.project
          ? fake.projects.find((p) => p.name === String(body.project))?.path
          : undefined;
        if (outsideHome(server, at) && at !== saved) {
          return problem(
            403,
            'setup.folder-outside-home',
            'That folder is outside your home folder',
          );
        }
        return { body: detectDraft(server, at) };
      }
      case route === 'POST /v1/setup/names': {
        const editing = body.project ? String(body.project) : undefined;
        if (editing && !fake.projects.some((p) => p.name === editing)) {
          return problem(404, 'control.not-found', `There is no project ${editing}`);
        }
        const name = String(body.name ?? '').trim();
        const alias = String(body.alias ?? '').trim();
        const result: Record<string, unknown> = {};
        const clash = (field: 'name' | 'alias', what: string) =>
          (result[field] = {
            code: 'setup.name-taken',
            level: 'error',
            title: `A project called ${what} already exists`,
          });
        if (fake.projects.some((p) => p.name !== editing && p.name === name)) clash('name', name);
        if (
          alias &&
          fake.projects.some(
            (p) => p.name !== editing && p.alias?.toLowerCase() === alias.toLowerCase(),
          )
        ) {
          clash('alias', alias);
        }
        return { body: result };
      }
      case route === 'POST /v1/setup/registry':
        return { body: {} };
      case route === 'POST /v1/setup/presets':
        return { body: { notes: null } };
      case route === 'POST /v1/servers': {
        const name = String(body.name ?? '').trim();
        const sshHost = String(body.sshHost ?? '').trim();
        if (!name || !sshHost || name === 'local') {
          return problem(422, 'setup.invalid', 'A server needs a name and an SSH host');
        }
        if (name === 'local' || fake.servers.some((s) => s.name === name)) {
          return problem(409, 'setup.name-taken', `A server called ${name} already exists`);
        }
        const record = { name, sshHost };
        fake.servers.push(record);
        await changed();
        return { status: 201, body: serverSetup(record) };
      }
      case route.startsWith('PUT /v1/servers/'): {
        const server = fake.servers.find((s) => s.name === last);
        if (!server) return problem(404, 'control.not-found', `There is no server ${last}`);
        const name = String(body.name ?? '').trim();
        if (name !== last && (name === 'local' || fake.servers.some((s) => s.name === name))) {
          return problem(409, 'setup.name-taken', `A server called ${name} already exists`);
        }
        for (const p of fake.projects) if (p.server === last) p.server = name;
        server.name = name;
        server.sshHost = String(body.sshHost ?? server.sshHost);
        await changed();
        return { body: serverSetup(server) };
      }
      case route.startsWith('DELETE /v1/servers/'): {
        if (last === 'local')
          return problem(409, 'setup.local-server', 'This machine cannot be removed');
        if (!fake.servers.some((s) => s.name === last)) {
          return problem(404, 'control.not-found', `There is no server ${last}`);
        }
        fake.servers = fake.servers.filter((s) => s.name !== last);
        fake.projects = fake.projects.filter((p) => p.server !== last);
        await changed();
        return { status: 204 };
      }
      case route === 'POST /v1/projects':
        return saveProject(body);
      case route.startsWith('PUT /v1/projects/') && segments.length === 5:
        return saveProject(body, last);
      case route.startsWith('DELETE /v1/projects/') && segments.length === 5: {
        if (!fake.projects.some((p) => p.name === last)) {
          return problem(404, 'control.not-found', `There is no project ${last}`);
        }
        fake.projects = fake.projects.filter((p) => p.name !== last);
        await changed();
        return { status: 204 };
      }
      default:
        return undefined;
    }
  }

  return { fake, handle };
}
