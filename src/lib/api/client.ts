// The app's client for the core's API, served on the page's own origin at /api. Reads are plain
// GETs. Writes carry the token from GET /api/v1/session in X-Nearhost-CSRF and always say
// Content-Type: application/json, body or not, or the core's gate refuses them.
import type {
  GetArgs,
  GetPaths,
  MethodsOf,
  Problem,
  Response200,
  ResponseOf,
  SendArgs,
  SendOptions,
  Session,
  WritePaths,
} from './types.js';

/** A failed answer from the API, with the problem it was answered with. */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem;
  /** Seconds to wait before trying again, when the answer had a Retry-After. */
  readonly retryAfter?: number;

  constructor(status: number, problem: Problem, retryAfter?: number) {
    super(problem.detail ? `${problem.title}: ${problem.detail}` : problem.title);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

/**
 * A 401: the browser has neither the page's cookie nor a paired device's. (Not the 401 of a
 * refused SSH password, `ssh.password-refused`, which is a plain ApiError.)
 */
export class NotSignedIn extends ApiError {
  constructor(problem: Problem) {
    super(401, problem);
    this.name = 'NotSignedIn';
  }
}

export interface ClientObserver {
  /** The core answered a request successfully. */
  answered?(): void;
  /** The core answered 401. */
  signedOut?(): void;
}

export interface Client {
  /** Where the API is, such as /api. */
  readonly base: string;
  /** The address of path (such as /v1/events?after=3) under the base. */
  url(path: string): string;
  /** Reads the session, keeping its token for writes. */
  session(): Promise<Session>;
  /**
   * Reads path, filling its parameters from init.params, which a templated path requires; a signal
   * ends the read early, as fetch's does.
   */
  get<P extends GetPaths>(path: P, ...init: GetArgs<P>): Promise<Response200<P>>;
  /**
   * Writes to path with body; a templated path requires its parameters after the body. Last, how it
   * is sent.
   */
  send<P extends WritePaths, M extends MethodsOf<P>>(
    method: M,
    path: P,
    ...args: SendArgs<P, M>
  ): Promise<ResponseOf<P, M>>;
  /** Tells observer of answers and sign-outs until the returned function is called. */
  observe(observer: ClientObserver): () => void;
}

const writeRefused = 'proxy.api-write-refused';

export function createClient(opts: { base?: string; fetch?: typeof fetch } = {}): Client {
  const base = opts.base ?? '/api';
  const doFetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const observers = new Set<ClientObserver>();
  let token: Promise<string> | undefined;

  const url = (path: string) => base + path;

  function tell(event: keyof ClientObserver) {
    for (const observer of observers) observer[event]?.();
  }

  // Sends one request and returns its answer's body: the JSON, or undefined when it is empty.
  async function request(method: string, path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await doFetch(url(path), { ...init, method });
    const text = await res.text();
    if (!res.ok) throw failure(res, text);
    let body: unknown;
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        throw new ApiError(res.status, made(res.status, 'The answer was not JSON'));
      }
    }
    tell('answered');
    return body;
  }

  function failure(res: Response, text: string): ApiError {
    let problem: Problem | undefined;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && 'title' in parsed) problem = parsed as Problem;
    } catch {
      // Not a problem from the core, such as a proxy's error page.
    }
    problem ??= made(res.status, res.statusText || `The core answered ${res.status}`);
    // A server refusing an SSH password answers 401 too; that is about the password, not this device.
    if (res.status === 401 && problem.code !== 'ssh.password-refused') {
      tell('signedOut');
      return new NotSignedIn(problem);
    }
    return new ApiError(res.status, problem, retryAfterOf(res.headers.get('Retry-After')));
  }

  async function session(): Promise<Session> {
    const read = request('GET', '/v1/session') as Promise<Session>;
    const next = read.then((s) => s.csrf);
    token = next;
    // A failed read leaves no token behind, so the next write reads the session again.
    next.catch(() => {
      if (token === next) token = undefined;
    });
    return read;
  }

  async function write(
    method: string,
    path: string,
    body: unknown,
    csrf: string,
    { keepalive }: Partial<SendOptions> = {},
  ) {
    return request(method, path, {
      keepalive,
      headers: { 'X-Nearhost-CSRF': csrf, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  type Loose =
    | {
        params?: Record<string, string>;
        query?: Record<string, string | undefined>;
        signal?: AbortSignal;
      }
    | undefined;

  return {
    base,
    url,
    session,
    async get(path, ...rest) {
      const init = rest[0] as Loose;
      const query = searchOf(init?.query);
      return request('GET', fill(path, init?.params) + query, {
        signal: init?.signal,
      }) as Promise<never>;
    },
    async send(method, path, ...[body, ...rest]) {
      const [params, options] = (path.includes('{') ? rest : [undefined, ...rest]) as [
        Record<string, string>?,
        SendOptions?,
      ];
      const filled = fill(path, params);
      const csrf = await (token ?? session().then((s) => s.csrf));
      try {
        return (await write(method, filled, body, csrf, options)) as never;
      } catch (error) {
        // The token changes when the device is paired again: read it once more and retry once.
        if (
          !(error instanceof ApiError) ||
          error.status !== 403 ||
          error.problem.code !== writeRefused
        )
          throw error;
        const fresh = await session();
        return (await write(method, filled, body, fresh.csrf, options)) as never;
      }
    },
    observe(observer) {
      observers.add(observer);
      return () => observers.delete(observer);
    },
  };
}

// A Retry-After is a number of seconds or an HTTP date; either is seconds from now.
function retryAfterOf(header: string | null): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

function made(status: number, title: string): Problem {
  return { error: title, title, status };
}

// A read's query, `?a=1&b=2`, leaving out what is undefined; '' when nothing is left.
function searchOf(query: Record<string, string | undefined> | undefined): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

function fill(path: string, params: Record<string, string> | undefined): string {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = params?.[name];
    if (value === undefined) throw new Error(`missing path parameter ${name} for ${path}`);
    return encodeURIComponent(value);
  });
}
