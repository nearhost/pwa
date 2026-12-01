// What the core works out about a folder (the draft the project form starts from), and the check
// of a project's name and alias as they are typed. Each holds the answer to its last request only:
// an answer to one sent before it is dropped.
import { ApiError, type Client } from '#lib/api/client.js';
import type { Draft, NamesResult, Problem } from '#lib/api/types.js';
import { apiClient } from '#lib/state.svelte.js';
import { problemOf } from '../problems.js';
import { Wait } from '../wait.svelte.js';

type SetupClient = Pick<Client, 'send'>;

export class DraftState {
  /** What the core found in the folder last looked at. */
  draft: Draft | undefined = $state();
  /** Whether a folder is being looked at. */
  busy = $state(false);
  /** The folder being looked at, or last looked at. */
  folder = $state('');
  /** Why the folder could not be looked at. */
  problem: Problem | undefined = $state();
  /** A 429's wait. */
  readonly wait = new Wait();

  private generation = 0;
  private readonly client: () => SetupClient;

  /** How many looks have been asked for (or cleared) so far: the last one is the latest. */
  get latest(): number {
    return this.generation;
  }

  constructor(client: () => SetupClient = apiClient) {
    this.client = client;
  }

  /**
   * Works out the folder path on server, with project the one being edited; resolves to the
   * draft, or undefined when it failed or another detect was asked for since.
   */
  async detect(server: string, path: string, project?: string): Promise<Draft | undefined> {
    const generation = ++this.generation;
    this.busy = true;
    this.folder = path;
    this.problem = undefined;
    this.draft = undefined;
    try {
      const draft = await this.client().send('POST', '/v1/setup/detect', {
        server,
        path,
        ...(project !== undefined ? { project } : {}),
      });
      if (generation !== this.generation) return undefined;
      this.draft = draft;
      return draft;
    } catch (error) {
      if (generation !== this.generation) return undefined;
      this.problem = problemOf(error);
      if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
        this.wait.start(error.retryAfter);
      }
      return undefined;
    } finally {
      if (generation === this.generation) this.busy = false;
    }
  }

  /** Forgets the draft (another machine or folder), dropping an answer still to come. */
  clear() {
    this.generation++;
    this.busy = false;
    this.draft = undefined;
    this.problem = undefined;
    this.folder = '';
  }
}

/** The check of a name and alias, 300 ms after the last change. */
export class NamesCheck {
  /** What is wrong with each, from the last check of what is typed now. */
  result: NamesResult = $state({});
  /** Whether a check of what is typed now is still to come. */
  pending = $state(false);

  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly client: () => SetupClient;
  private readonly delay: number;

  constructor(client: () => SetupClient = apiClient, delay = 300) {
    this.client = client;
    this.delay = delay;
  }

  /** The name or alias changed: check them once typing stops. */
  change(name: string, alias: string, project?: string) {
    const generation = ++this.generation;
    this.result = {};
    this.pending = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.client()
        .send('POST', '/v1/setup/names', {
          name,
          alias,
          ...(project !== undefined ? { project } : {}),
        })
        .then(
          (result) => {
            if (generation === this.generation) this.result = result ?? {};
          },
          () => {
            // The save says what is wrong all the same.
          },
        )
        .finally(() => {
          if (generation === this.generation) this.pending = false;
        });
    }, this.delay);
  }

  /** Forgets what the last check said, as names from a new draft are the core's own. */
  clear() {
    this.generation++;
    clearTimeout(this.timer);
    this.result = {};
    this.pending = false;
  }
}
