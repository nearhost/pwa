// The fake core the end-to-end tests run the app against. Each page gets its own: Playwright's
// route mocks answer the HTTP API (/api/v1/session, /api/v1/state and any route a test adds), and
// an init script puts a stand-in EventSource on the page, which the test drives from Node: open
// the stream, send envelopes and heartbeats, drop it. Nothing is shared between tests, so they run
// in parallel and in any browser. See the README's "End-to-end tests and the fake API".
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { Page, Request } from '@playwright/test';
import { session as makeSession, state as makeState } from '../src/lib/api/testing.js';
import type {
  DeviceInfo,
  Envelope,
  LinkInfo,
  NetworkInfo,
  NotificationRecord,
  PushInfo,
  PushResult,
  PushSettings,
  Session,
  State,
  Status,
} from '../src/lib/api/types.js';
import { createSetup, type FakeSetup, type SetupOptions } from './fake-setup.js';

export type {
  FakeSetup,
  SetupOptions,
  SetupProjectRecord,
  SetupServerRecord,
} from './fake-setup.js';
export { envelope } from '../src/lib/api/testing.js';

export interface FakeRequest {
  method: string;
  path: string;
  body: unknown;
}

type Answer = { status?: number; body?: unknown; headers?: Record<string, string> };
type Handler = (request: FakeRequest) => Answer | Promise<Answer>;

export interface FakeApiOptions {
  /** Merged over a state with nothing in it at seq 1. */
  state?: Partial<State>;
  /** Merged over a session for the machine leto. */
  session?: Partial<Session>;
  /** Answer every API request with 401, as for a browser that is not paired. */
  signedOut?: boolean;
  /** The paired devices; by default this device (the session's) and a phone. */
  devices?: DeviceInfo[];
  /**
   * How the core serves the network, merged over serving at nearhost.lab.example.dev with Let's
   * Encrypt's certificates; null for a core that does not.
   */
  network?: Partial<NetworkInfo> | null;
  /**
   * What the core says of this device's pushes, merged over a networked core this device takes none
   * from yet. Without it the core is one from before notifications: its push routes are 404.
   */
  push?: Partial<PushInfo>;
  /** The link with another core, as GET /api/v1/status has it: none unless given. */
  link?: Partial<LinkInfo>;
  /** The notifications it keeps. Without it the core is one from before them: their routes are 404. */
  notifications?: NotificationRecord[];
  /** Open the event stream as soon as the app connects (the default), or leave it to the test. */
  open?: boolean;
  /**
   * Answer the state as the core does on a networked machine: a route's networkUrl only while the
   * proxy serves its project (running, degraded, or in error with the site it keeps after a forward
   * failed), so a project started after a read has none until the next.
   */
  networkWhileRunning?: boolean;
  /**
   * An in-memory core for the setup screens: every setup route in the schema answers from it, and
   * a save updates `api.state` and sends a config envelope. See SetupOptions.
   */
  setup?: SetupOptions;
}

export interface FakeApi {
  /** The state GET /api/v1/state answers with now. */
  state: State;
  /** The devices GET /api/v1/devices answers with now; DELETE takes one out. */
  devices: DeviceInfo[];
  /** Whether every API request is answered 401 now: set by the option, or by unpairing this device. */
  signedOut: boolean;
  /** Every API request the app made, oldest first. */
  requests: FakeRequest[];
  /** Answers `METHOD /api/v1/...` with handler; it takes precedence over the defaults. */
  on(key: string, handler: Handler): void;
  /** Waits for the app to open the stream, and opens it if the test chose to. */
  open(): Promise<void>;
  /** Sends envelopes on the open stream, in order. */
  send(...envelopes: Envelope[]): Promise<void>;
  heartbeat(): Promise<void>;
  /** Drops the stream, as a network that goes away does. */
  drop(): Promise<void>;
  /** How many streams the app has opened. */
  streams(): Promise<number>;
  /**
   * The documents served below /d/, by path without the query, as the core serves them: a Markdown
   * body in the core's page around it, or an HTML document as it is. See serveDocument.
   */
  documents: Record<string, FakeDocument>;
  /** Every request below /d/, path and query, oldest first. */
  documentRequests: string[];
  /**
   * What a file of a collection in the state is answered with instead of itself, by path without
   * the query (`/d/C1/2/hero-stack.jpg`): a status, such as 404 for one that is gone.
   */
  mediaStatus: Record<string, number>;
  /** The link GET /api/v1/status answers with now, over one with mini that answers; none when undefined. */
  link: Partial<LinkInfo> | undefined;
  /** This device's pushes. */
  push: FakePush;
  /**
   * The history GET /api/v1/notifications answers with now, newest first; marking as read changes
   * it. A test sends the envelopes itself. Undefined for a core that has none.
   */
  notifications: NotificationRecord[] | undefined;
  /** The setup core's servers, projects, trusted host keys and so on; set with the `setup` option. */
  setup: FakeSetup;
}

/** The push routes, `/api/v1/push` and below. A test changes what they answer at any time. */
export interface FakePush {
  /** What GET answers; subscribing and unsubscribing set its endpoint, saving settings those. */
  info: PushInfo | undefined;
  /** Answers every push route instead, such as a 409 for a browser that is not paired. */
  refuse: Answer | undefined;
  /** What a test push comes to. */
  test: PushResult;
  /** The machine they come through elsewhere, while this device has them from here too. */
  passed?: string;
  /** Every write to the push routes, oldest first, refused ones too. */
  sent: FakeRequest[];
}

export type FakeDocument = { markdown: string; title: string } | { html: string };

declare global {
  interface Window {
    __nearhostFakeEvents?: {
      instances: {
        url: string;
        closed: boolean;
        open(): void;
        message(data: string): void;
        named(type: string, data: string): void;
        error(): void;
      }[];
      autoOpen: boolean;
    };
  }
}

export async function fakeApi(page: Page, opts: FakeApiOptions = {}): Promise<FakeApi> {
  const handlers = new Map<string, Handler>();
  const requests: FakeRequest[] = [];
  const api: FakeApi = {
    // A copy, so a test that changes its state never changes a fixture another test shares.
    state: makeState(1, structuredClone(opts.state)),
    devices: [],
    signedOut: opts.signedOut ?? false,
    requests,
    on: (key, handler) => void handlers.set(key, handler),
    async open() {
      await page.waitForFunction(() => {
        const last = window.__nearhostFakeEvents?.instances.at(-1);
        return !!last && !last.closed;
      });
      await page.evaluate(() => window.__nearhostFakeEvents!.instances.at(-1)!.open());
    },
    async send(...envelopes) {
      // As the core's: the state is as new as everything sent (a reset starts the numbers again),
      // so a read the app makes after these never leaves a gap behind it.
      // A project's state change is in the state from then on, as the core's.
      for (const e of envelopes) {
        api.state.seq = e.kind === 'reset' ? e.seq : Math.max(api.state.seq, e.seq);
        const change = e.kind === 'event' ? e.event : undefined;
        const project = change?.Project ? api.state.projects?.[change.Project] : undefined;
        if (change?.State && project) {
          project.State = change.State;
          const prefix = `state: ${change.State}: `;
          project.Message = change.Message.startsWith(prefix)
            ? change.Message.slice(prefix.length)
            : '';
        }
      }
      await page.evaluate((all) => {
        const last = window.__nearhostFakeEvents!.instances.at(-1)!;
        for (const e of all) last.message(JSON.stringify(e));
      }, envelopes);
    },
    async heartbeat() {
      await page.evaluate(() =>
        window.__nearhostFakeEvents!.instances.at(-1)!.named('heartbeat', '{}'),
      );
    },
    async drop() {
      await page.evaluate(() => window.__nearhostFakeEvents!.instances.at(-1)!.error());
    },
    streams: () => page.evaluate(() => window.__nearhostFakeEvents?.instances.length ?? 0),
    documents: {},
    documentRequests: [],
    mediaStatus: {},
    link: opts.link,
    push: {
      info: opts.push && {
        available: true,
        // Any 65 bytes that begin as an uncompressed point do for the tests' stand-in browser.
        publicKey: Buffer.from([4, ...Array(64).keys()]).toString('base64url'),
        endpoint: '',
        settings: { off: [], muted: [] },
        events: ['requests', 'opened', 'projects', 'problems', 'devices'],
        ...structuredClone(opts.push),
      },
      refuse: undefined,
      test: { id: 'test', duplicate: false, delivered: 1 },
      sent: [],
    },
    notifications: structuredClone(opts.notifications),
    setup: undefined as unknown as FakeSetup,
  };
  const setupCore = opts.setup ? createSetup(opts.setup, api) : undefined;
  if (setupCore) api.setup = setupCore.fake;
  for (const [key, handler] of Object.entries(opts.setup?.overrides ?? {}))
    handlers.set(key, handler);
  const session = makeSession(opts.session);
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  api.devices = structuredClone(
    opts.devices ?? [
      ...(session.device
        ? [
            {
              name: session.device,
              paired: new Date(now - day).toISOString(),
              last_seen: new Date(now).toISOString(),
              last_addr: '192.168.77.20:51234',
            },
          ]
        : []),
      {
        name: 'Phone',
        paired: new Date(now - 7 * day).toISOString(),
        last_seen: new Date(now - 3 * day).toISOString(),
        last_addr: '192.168.77.21:50410',
      },
    ],
  );
  const network: NetworkInfo | undefined =
    opts.network === null
      ? undefined
      : {
          on: true,
          listening: true,
          url: 'https://nearhost.lab.example.dev',
          certificates: 'acme',
          ...opts.network,
        };

  await page.addInitScript((autoOpen: boolean) => {
    type Listener = (event: MessageEvent) => void;
    class FakeEventSource {
      url: string;
      closed = false;
      readyState = 0;
      onopen: ((event: Event) => void) | null = null;
      onmessage: Listener | null = null;
      onerror: ((event: Event) => void) | null = null;
      private listeners = new Map<string, Listener[]>();

      constructor(url: string | URL) {
        this.url = String(url);
        state.instances.push(this);
        if (state.autoOpen) setTimeout(() => this.open(), 0);
      }
      addEventListener(type: string, listener: Listener) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
      }
      removeEventListener(type: string, listener: Listener) {
        this.listeners.set(
          type,
          (this.listeners.get(type) ?? []).filter((l) => l !== listener),
        );
      }
      close() {
        this.closed = true;
        this.readyState = 2;
      }
      open() {
        if (this.closed) return;
        this.readyState = 1;
        this.onopen?.(new Event('open'));
      }
      message(data: string) {
        if (!this.closed) this.onmessage?.(new MessageEvent('message', { data }));
      }
      named(type: string, data: string) {
        if (this.closed) return;
        for (const l of this.listeners.get(type) ?? []) l(new MessageEvent(type, { data }));
      }
      error() {
        if (!this.closed) this.onerror?.(new Event('error'));
      }
    }
    const state = { instances: [] as FakeEventSource[], autoOpen };
    window.__nearhostFakeEvents = state;
    Object.defineProperty(window, 'EventSource', { value: FakeEventSource, configurable: true });
  }, opts.open ?? true);

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const fake: FakeRequest = {
      method: request.method(),
      path: url.pathname + url.search,
      body: parseBody(request),
    };
    // What tests and their output may show never holds a password: the handlers get the real
    // request, the record gets a copy with the install-key password replaced.
    const recorded: FakeRequest = { ...fake };
    if (
      url.pathname.endsWith('/setup/ssh/install-key') &&
      recorded.body &&
      typeof recorded.body === 'object' &&
      'password' in recorded.body
    ) {
      recorded.body = { ...recorded.body, password: '•' };
    }
    requests.push(recorded);
    const json = (status: number, body: unknown, headers?: Record<string, string>) =>
      route.fulfill({
        status,
        headers,
        contentType: status >= 400 ? 'application/problem+json' : 'application/json',
        body: body === undefined ? '' : JSON.stringify(body),
      });
    if (api.signedOut) {
      return json(401, {
        error: 'Sign in',
        title: 'Sign in',
        status: 401,
        code: 'proxy.api-sign-in',
      });
    }
    // The core's gate: a write needs the session's token and says it is JSON, body or not.
    if (fake.method !== 'GET' && fake.method !== 'HEAD') {
      const headers = request.headers();
      if (
        headers['x-nearhost-csrf'] !== session.csrf ||
        !headers['content-type']?.startsWith('application/json')
      ) {
        return json(403, {
          error: 'Write refused',
          title: 'Write refused',
          status: 403,
          code: 'proxy.api-write-refused',
        });
      }
    }
    if (fake.method !== 'GET' && url.pathname.startsWith('/api/v1/push')) api.push.sent.push(fake);
    const handler = handlers.get(`${fake.method} ${url.pathname}`);
    if (handler) {
      const answer = await handler(fake);
      return json(answer.status ?? 200, answer.body, answer.headers);
    }
    const pushAnswer = answerPush(api.push, fake, url);
    if (pushAnswer) return json(pushAnswer.status ?? 200, pushAnswer.body, pushAnswer.headers);
    if (api.notifications && url.pathname === '/api/v1/notifications' && fake.method === 'GET') {
      const unread = api.notifications.filter((n) => !n.read).length;
      return json(200, { notifications: api.notifications, unread });
    }
    if (api.notifications && url.pathname === '/api/v1/notifications/read') {
      const { ids, all } = fake.body as { ids?: string[]; all?: boolean };
      for (const n of api.notifications) if (all || ids?.includes(n.id)) n.read = true;
      return json(204, undefined);
    }
    // What a device's app says of itself: that it is in view, and what it showed.
    if (
      api.push.info &&
      fake.method === 'POST' &&
      /^\/api\/v1\/notifications\/(presence|[^/]+\/shown)$/.test(url.pathname)
    ) {
      return json(204, undefined);
    }
    const setupAnswer = await setupCore?.handle(fake, url);
    if (setupAnswer) return json(setupAnswer.status ?? 200, setupAnswer.body, setupAnswer.headers);
    if (fake.method === 'GET' && url.pathname === '/api/v1/session') return json(200, session);
    if (fake.method === 'GET' && url.pathname === '/api/v1/state') {
      return json(200, opts.networkWhileRunning ? servedState(api.state) : api.state);
    }
    if (fake.method === 'GET' && url.pathname === '/api/v1/status') {
      const status: Status = {
        info: {
          api: 1,
          version: '0.17.0',
          pid: 4242,
          started: new Date(now - day).toISOString(),
          startedBy: 'service',
          reloads: true,
          ...(api.state.info as Partial<Status['info']>),
        },
        servers: null,
        projects: null,
        approvals: null,
        page: network?.url || 'https://nearhost.localhost',
        network,
        ...(api.link && {
          link: {
            linked: true,
            machine: 'mini',
            url: 'https://nearhost.mini.example.dev',
            joined: false,
            watch: true,
            in_step: true,
            state: 'answering',
            last_answered: new Date(now - 5 * 60_000).toISOString(),
            ...api.link,
          },
        }),
      };
      return json(200, status);
    }
    // A server's connection: answered 204 for a server in the state, else as the core's 404. A test
    // changes the state itself (and sends a config envelope) to say what the connection became.
    const connection = /^\/api\/v1\/servers\/([^/]+)\/(connect|disconnect|reconnect)$/.exec(
      url.pathname,
    );
    if (fake.method === 'POST' && connection) {
      const name = decodeURIComponent(connection[1]);
      if (!api.state.servers?.[name]) {
        return json(404, {
          error: 'Unknown server',
          title: `No server is called ${name}`,
          status: 404,
          code: 'control.not-found',
        });
      }
      return json(204, undefined);
    }
    // As the core's: devices are listed and unpaired only while it serves the network.
    if (url.pathname === '/api/v1/devices' || url.pathname.startsWith('/api/v1/devices/')) {
      if (!network?.on) {
        return json(409, {
          error: 'Not networked',
          title: 'This machine does not serve the network',
          status: 409,
          code: 'network.off',
        });
      }
      if (fake.method === 'GET' && url.pathname === '/api/v1/devices') {
        return json(200, api.devices);
      }
      const name = decodeURIComponent(url.pathname.slice('/api/v1/devices/'.length));
      if (fake.method === 'DELETE' && name && !name.includes('/')) {
        if (!api.devices.some((d) => d.name === name)) {
          return json(404, {
            error: 'Unknown device',
            title: `No paired device is called ${name}`,
            status: 404,
            code: 'device.unknown',
          });
        }
        api.devices = api.devices.filter((d) => d.name !== name);
        // This device's credential is gone with it: from now on the core answers 401.
        if (name === session.device) api.signedOut = true;
        return json(204, undefined);
      }
    }
    return json(404, {
      error: 'Not found',
      title: `The fake API has no route for ${fake.method} ${url.pathname}`,
      status: 404,
      code: 'control.not-found',
    });
  });

  await page.route(/^https?:\/\/localhost(:\d+)?\/d\//, (route) => {
    const url = new URL(route.request().url());
    api.documentRequests.push(url.pathname + url.search);
    const file = mediaFile(api.state, url.pathname);
    if (file) {
      const status = api.mediaStatus[url.pathname];
      return route.fulfill(status ? { status, body: '' } : serveMedia(file, route.request()));
    }
    return route.fulfill(serveDocument(api.documents[url.pathname], url.searchParams));
  });

  return api;
}

// The push routes of a core that has them, or undefined for the 404 of one that doesn't.
function answerPush(push: FakePush, { method, body }: FakeRequest, url: URL): Answer | undefined {
  if (!url.pathname.startsWith('/api/v1/push')) return undefined;
  if (push.refuse) return push.refuse;
  if (!push.info) return undefined;
  switch (`${method} ${url.pathname.slice('/api/v1'.length)}`) {
    case 'GET /push':
      return { body: push.info };
    case 'PUT /push/subscription': {
      const { endpoint, anyway } = body as { endpoint: string; anyway?: boolean };
      if (push.info.through && !anyway) {
        const title = `Notifications come through Nearhost on ${push.info.through}`;
        return {
          status: 409,
          body: { error: title, title, status: 409, code: 'notify.through-link' },
        };
      }
      // Remembered until this device is turned off.
      push.passed ??= push.info.through;
      delete push.info.through;
      push.info.endpoint = endpoint;
      return { status: 204 };
    }
    case 'DELETE /push/subscription':
      push.info.endpoint = '';
      if (push.passed) push.info.through = push.passed;
      delete push.passed;
      return { status: 204 };
    case 'PUT /push/settings':
      push.info.settings = body as PushSettings;
      return { status: 204 };
    case 'POST /push/test':
      return { body: push.test };
    default:
      return undefined;
  }
}

// The app's document stylesheet, which the core inlines into a themed document.
const documentsCSS = readFileSync(new URL('../static/documents.css', import.meta.url), 'utf8');

// The core's policies for documents (internal/documents/serve.go and theme.go).
const csp = {
  markdown:
    "sandbox allow-popups; default-src 'none'; base-uri 'none'; style-src 'unsafe-inline'; img-src 'self' data: https:",
  html: 'sandbox allow-scripts allow-popups allow-forms',
  themedHTML: "sandbox allow-popups allow-forms; script-src 'none'",
};

/**
 * Answers a /d/ request as the core does: ?theme=paper or app (with scheme=light or dark) marks
 * <html> with data-nh-theme (and data-nh-scheme) and inlines documents.css first in <head>; any
 * other theme is the document as written. A Markdown document is the core's page: the title, a
 * home link and the body in <article>. A path not in documents is the core's 404.
 */
export function serveDocument(doc: FakeDocument | undefined, query: URLSearchParams) {
  if (!doc) {
    return {
      status: 404,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>Not found</title><h1>This document isn’t served</h1>',
    };
  }
  const name = query.get('theme');
  const theme = name === 'paper' || name === 'app' ? name : undefined;
  const scheme = query.get('scheme');
  let attrs = '';
  if (theme) {
    attrs = ` data-nh-theme="${theme}"`;
    if (scheme === 'light' || scheme === 'dark') attrs += ` data-nh-scheme="${scheme}"`;
  }
  const style = theme ? `<style>\n${documentsCSS}</style>\n` : '';
  if ('markdown' in doc) {
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: { 'Content-Security-Policy': csp.markdown },
      body:
        `<!doctype html>\n<html lang="en"${attrs}>\n<head>\n<meta charset="utf-8">\n` +
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
        `<meta name="color-scheme" content="light dark">\n<title>${doc.title}</title>\n` +
        `${style || '<style>body{font-family:serif}</style>\n'}</head>\n<body>\n` +
        `<a class="home" href="/">Nearhost</a>\n<article>\n${doc.markdown}</article>\n</body>\n</html>\n`,
    };
  }
  const body = theme
    ? doc.html.replace(/<html([^>]*)>/i, `<html$1${attrs}>`).replace(/<head>/i, `<head>${style}`)
    : doc.html;
  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    headers: { 'Content-Security-Policy': theme ? csp.themedHTML : csp.html },
    body,
  };
}

// The file a path names, /d/<collection id>/<n>/<file name>: only a listed number answers, and
// only with its own name.
function mediaFile(state: State, path: string): string | undefined {
  const [, , id, n, name, ...more] = path.split('/').map(decodeURIComponent);
  const file = state.media?.find((c) => c.ID === id)?.Files[Number(n) - 1];
  return more.length === 0 && file?.Name === name ? name : undefined;
}

// One small file of each type, under the name it has in the heroes fixture.
const mediaTypes: Record<string, { type: string; stand: string }> = {
  '.jpg': { type: 'image/jpeg', stand: 'hero-linen.jpg' },
  '.mp4': { type: 'video/mp4', stand: 'checkout-demo.mp4' },
  '.mp3': { type: 'audio/mpeg', stand: 'order-placed.mp3' },
};

/**
 * Answers for a collection's file as the core does, with single byte ranges, HEAD and 416: the
 * file in tests/media of that name, or one of the same type for a name that isn't there.
 */
export function serveMedia(name: string, request: Pick<Request, 'method' | 'headers'>) {
  const known = mediaTypes[extname(name).toLowerCase()];
  if (!known) throw new Error(`tests/media has no file to stand in for ${name}`);
  const own = new URL(`media/${encodeURIComponent(name)}`, import.meta.url);
  const body = readFileSync(
    existsSync(own) ? own : new URL(`media/${known.stand}`, import.meta.url),
  );
  const size = body.length;
  const headers: Record<string, string> = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    ETag: `"${size.toString(16)}"`,
    'X-Content-Type-Options': 'nosniff',
  };
  const answer = (status: number, part: Buffer, more: Record<string, string> = {}) => ({
    status,
    contentType: known.type,
    headers: { ...headers, ...more },
    body: request.method() === 'HEAD' ? '' : part,
  });
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers()['range'] ?? '');
  if (!range || (!range[1] && !range[2])) return answer(200, body);
  // bytes=-n is the last n.
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start >= size || end < start) {
    return answer(416, Buffer.alloc(0), { 'Content-Range': `bytes */${size}` });
  }
  return answer(206, body.subarray(start, end + 1), {
    'Content-Range': `bytes ${start}-${end}/${size}`,
  });
}

// The state with a route's networkUrl only where the proxy serves its project, as a networked core
// gives it: running or degraded, or in error with the site it keeps after a forward failed.
function servedState(state: State): State {
  const copy = structuredClone(state);
  for (const [name, site] of Object.entries(copy.sites ?? {})) {
    const served = ['running', 'degraded', 'error'].includes(copy.projects?.[name]?.State ?? '');
    if (served) continue;
    for (const route of site.routes ?? []) delete route.networkUrl;
  }
  return copy;
}

function parseBody(request: Request): unknown {
  const text = request.postData();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
