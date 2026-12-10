// The Folder field's suggestions: the folders in the folder being typed, on the chosen machine,
// that start with what is typed after its last slash. A listing is asked for 300 ms after the last
// keystroke, one at a time (over SSH each is a login on the server), and kept while the form is
// open; an answer about an older text shows no problem, and one from before the machine changed
// is dropped. A refusal is shown once, until the text changes, and that folder isn't asked for
// again while the text stays in it; a 429 waits out its Retry-After. Folder names are shown as the
// core sends them.
import { ApiError, type Client } from '#lib/api/client.js';
import type { Folders, Problem } from '#lib/api/types.js';
import { displayPath, storedPath } from '#lib/paths.js';
import { apiClient } from '#lib/state.svelte.js';
import { SvelteMap } from 'svelte/reactivity';
import { problemOf } from '../problems.js';
import { Wait } from '../wait.svelte.js';

/**
 * What is typed as the folder to list and the start of a name in it: '' is home (and so is a
 * text with no slash), '~' home by name.
 */
export function parentOf(text: string): { parent: string; prefix: string } {
  text = storedPath(text);
  const i = text.lastIndexOf('/');
  if (i < 0) return text === '~' ? { parent: '~', prefix: '' } : { parent: '', prefix: text };
  const parent = text.slice(0, i) || '/';
  // A drive's own folder is /C:/, as the core lists it.
  return {
    parent: /^\/[A-Za-z]:$/.test(parent) ? `${parent}/` : parent,
    prefix: text.slice(i + 1),
  };
}

/**
 * A folder as a full path, with ~ and a relative path under home (as the core reads them), and
 * no slash at the end; as it is while home is not known.
 */
export function expand(text: string, home: string | undefined): string {
  let t = storedPath(text.trim());
  if (t.length > 1 && !/^\/[A-Za-z]:\/$/.test(t)) t = t.replace(/\/+$/, '');
  if (t.startsWith('/')) return t;
  if (home === undefined) return t;
  if (t === '' || t === '~') return home;
  if (t.startsWith('~/')) return home + t.slice(1);
  return `${home}/${t}`;
}

// The path a listing of parent asks for: '' for home; undefined while home is needed and unknown.
function pathOf(parent: string, home: string | undefined): string | undefined {
  if (parent === '' || parent === '~') return '';
  if (parent.startsWith('/')) return parent;
  return home === undefined ? undefined : expand(parent, home);
}

// A suggestion as the text it puts in the field, in the form the user typed its folder.
function join(parent: string, name: string): string {
  if (parent === '') return `~/${name}`;
  if (parent === '/') return `/${name}`;
  if (parent.endsWith('/')) return `${parent}${name}`;
  return `${parent}/${name}`;
}

type FolderClient = Pick<Client, 'get'>;

export class FolderList {
  /** What the field holds now. */
  text = $state('');
  /** The home folder on the machine, once its listing came. */
  home: string | undefined = $state();
  /** Why the folder typed can't be listed, until the text changes. */
  problem: Problem | undefined = $state();
  /** An ssh failure: the machine can't be listed, so nothing more is asked until retry or reset. */
  down = $state(false);
  /** A 429's wait: no listing until it ends. */
  readonly wait = new Wait();

  private listings = new SvelteMap<string, Folders>();
  private failed: string | undefined;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private readonly server: () => string;
  private readonly client: () => FolderClient;
  private readonly delay: number;

  constructor(server: () => string, opts: { client?: () => FolderClient; delay?: number } = {}) {
    this.server = server;
    this.client = opts.client ?? apiClient;
    this.delay = opts.delay ?? 300;
  }

  /** The folders to suggest for the text, as text for the field. */
  get suggestions(): string[] {
    const { parent, prefix } = parentOf(this.text);
    const path = pathOf(parent, this.home);
    const listing = path === undefined ? undefined : this.listings.get(path);
    if (!listing) return [];
    const start = prefix.toLowerCase();
    return (listing.folders ?? [])
      .filter((name) => name.toLowerCase().startsWith(start))
      .map((name) => join(parent, name))
      .map((path) => (storedPath(this.text) !== this.text ? displayPath(path) : path));
  }

  /** The field changed: list its folder once typing stops. */
  type(text: string) {
    if (text === this.text) return;
    this.text = text;
    if (!this.down) this.problem = undefined;
    if (this.target(text) !== this.failed) this.failed = undefined;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.run();
    }, this.delay);
  }

  /** The text as a full path, as the core reads it. */
  expanded(text = this.text): string {
    return expand(text, this.home);
  }

  /** Another machine: forget its listings and drop answers still to come. */
  reset() {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.wait.stop();
    this.listings.clear();
    this.home = undefined;
    this.failed = undefined;
    this.busy = false;
    this.down = false;
    this.problem = undefined;
    if (this.text !== '') {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.run();
      }, this.delay);
    }
  }

  /** Asks again after an ssh failure. */
  retry() {
    this.down = false;
    this.problem = undefined;
    this.failed = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.run();
  }

  /** Stops the timers, as the form closes. */
  close() {
    this.generation++;
    clearTimeout(this.timer);
    this.wait.stop();
  }

  // The listing text needs next: its folder's, or home's first for ~/… while home isn't known.
  private target(text: string): string {
    return pathOf(parentOf(text).parent, this.home) ?? '';
  }

  // Asks for the next listing the text needs, unless one is in flight or a 429 holds them back.
  private run() {
    if (this.busy || this.wait.active || this.down) return;
    const text = this.text;
    const path = this.target(text);
    if (this.listings.has(path) || path === this.failed) return;
    this.busy = true;
    const generation = this.generation;
    const server = this.server();
    this.client()
      .get('/v1/setup/folders', { query: { server, path: path === '' ? undefined : path } })
      .then(
        (listing) => {
          if (generation !== this.generation) return;
          this.listings.set(path, listing);
          // An answer for the text now clears what a 429 said while it waited.
          if (text === this.text) this.problem = undefined;
          if (path === '') {
            this.home = listing.path;
            this.listings.set(listing.path, listing);
          }
        },
        (error: unknown) => {
          if (generation !== this.generation) return;
          if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
            this.wait.start(error.retryAfter, () => this.run());
            this.problem = problemOf(error);
            return;
          }
          // Logging in to the machine failed: it fails for every folder on it.
          if (error instanceof ApiError && String(error.problem.code ?? '').startsWith('ssh.')) {
            this.down = true;
            this.problem = problemOf(error);
            return;
          }
          // About this text: shown, and that folder is not asked for again while typing in it.
          if (text === this.text) {
            this.problem = problemOf(error);
            this.failed = path;
          }
        },
      )
      .finally(() => {
        if (generation !== this.generation) return;
        this.busy = false;
        if (this.timer === undefined) this.run();
      });
  }
}
