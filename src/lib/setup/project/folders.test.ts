import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import type { Folders, Problem } from '#lib/api/types.js';
import { FolderList, expand, parentOf } from './folders.svelte.js';

type Call = {
  server: string;
  path: string | undefined;
  answer: (f: Folders) => void;
  fail: (e: unknown) => void;
};

// A client whose folder listings the test answers one by one.
function core() {
  const calls: Call[] = [];
  const client = {
    get(path: string, init: { query: { server: string; path?: string } }) {
      expect(path).toBe('/v1/setup/folders');
      return new Promise((resolve, reject) => {
        calls.push({
          server: init.query.server,
          path: init.query.path,
          answer: resolve,
          fail: reject,
        });
      });
    },
  };
  let server = 'local';
  const list = new FolderList(() => server, { client: () => client as never });
  return { calls, list, setServer: (s: string) => (server = s) };
}

const listing = (path: string, folders: string[]): Folders => ({
  path,
  parent: path.slice(0, path.lastIndexOf('/')),
  folders,
  truncated: false,
});

const refused = (status: number, code: string, retryAfter?: number) =>
  new ApiError(
    status,
    { error: code, title: `Refused: ${code}`, status, code } as Problem,
    retryAfter,
  );

// Lets the promise callbacks run.
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('parentOf', () => {
  it('splits what is typed into the folder to list and the start of a name in it', () => {
    expect(parentOf('')).toEqual({ parent: '', prefix: '' });
    expect(parentOf('~')).toEqual({ parent: '~', prefix: '' });
    expect(parentOf('~/Code/sto')).toEqual({ parent: '~/Code', prefix: 'sto' });
    expect(parentOf('~/Code/')).toEqual({ parent: '~/Code', prefix: '' });
    expect(parentOf('/srv/ap')).toEqual({ parent: '/srv', prefix: 'ap' });
    expect(parentOf('/sr')).toEqual({ parent: '/', prefix: 'sr' });
    expect(parentOf('Co')).toEqual({ parent: '', prefix: 'Co' });
  });
});

describe('expand', () => {
  it('puts the home folder for ~ and under it for a relative path', () => {
    expect(expand('~', '/home/ecs')).toBe('/home/ecs');
    expect(expand('~/Code/shop/', '/home/ecs')).toBe('/home/ecs/Code/shop');
    expect(expand('Code/shop', '/home/ecs')).toBe('/home/ecs/Code/shop');
    expect(expand('/srv/app', '/home/ecs')).toBe('/srv/app');
    expect(expand('~/Code', undefined)).toBe('~/Code');
  });

  it('never joins a drive path to home, and returns it in the stored form', () => {
    expect(expand('C:\\Users\\ecs\\proj', '/C:/Users/ecs')).toBe('/C:/Users/ecs/proj');
    expect(expand('c:/x/', '/C:/Users/ecs')).toBe('/C:/x');
    expect(expand('C:\\', '/C:/Users/ecs')).toBe('/C:/');
    expect(expand('C:\\x', undefined)).toBe('/C:/x');
    expect(expand('/C:/Users/ecs/proj', '/C:/Users/ecs')).toBe('/C:/Users/ecs/proj');
    expect(expand('proj', '/C:/Users/ecs')).toBe('/C:/Users/ecs/proj');
  });
});

describe('FolderList with a drive path', () => {
  it('lists the stored folder and suggests children as typed', async () => {
    const { calls, list } = core();
    list.type('C:\\Users\\e');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls[0]).toMatchObject({ path: '/C:/Users' });
    calls[0].answer(listing('/C:/Users', ['ecs', 'Public']));
    await settle();
    expect(list.suggestions).toEqual(['C:\\Users\\ecs']);
  });
});

describe('FolderList', () => {
  it('lists the folder 300 ms after the last keystroke, and filters by what is typed', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/C');
    await vi.advanceTimersByTimeAsync(200);
    list.type('/home/ecs/Co');
    await vi.advanceTimersByTimeAsync(299);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ server: 'local', path: '/home/ecs' });
    calls[0].answer(listing('/home/ecs', ['Code', 'code-old', 'Documents']));
    await settle();
    expect(list.suggestions).toEqual(['/home/ecs/Code', '/home/ecs/code-old']);
  });

  it('expands ~/ with the home listing’s path, and shows names as they are sent', async () => {
    const { calls, list } = core();
    list.type('~/Code/st');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBeUndefined();
    calls[0].answer(listing('/home/ecs', ['Code']));
    await settle();
    expect(list.home).toBe('/home/ecs');
    // Then the folder typed, at most one listing at a time.
    expect(calls).toHaveLength(2);
    expect(calls[1].path).toBe('/home/ecs/Code');
    calls[1].answer(listing('/home/ecs/Code', ['storefront', 'st�re', 'blog']));
    await settle();
    expect(list.suggestions).toEqual(['~/Code/storefront', '~/Code/st�re']);
  });

  it('has at most one listing in flight, and lists what is typed last once it ends', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/a/');
    await vi.advanceTimersByTimeAsync(300);
    list.type('/home/ecs/b/');
    await vi.advanceTimersByTimeAsync(300);
    list.type('/home/ecs/c/');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(1);
    calls[0].answer(listing('/home/ecs/a', ['x']));
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1].path).toBe('/home/ecs/c');
  });

  it('drops a late answer for an older text', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/a/');
    await vi.advanceTimersByTimeAsync(300);
    list.type('/home/ecs/b/');
    calls[0].fail(refused(422, 'setup.folder-unreadable'));
    await settle();
    // The problem was about another folder: not shown for this one.
    expect(list.problem).toBeUndefined();
    expect(list.suggestions).toEqual([]);
  });

  it('drops what a listing for another machine answers', async () => {
    const { calls, list, setServer } = core();
    list.type('/home/ecs/');
    await vi.advanceTimersByTimeAsync(300);
    setServer('build-box');
    list.reset();
    calls[0].answer(listing('/home/ecs', ['local-only']));
    await settle();
    expect(list.suggestions).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('keeps each listing while the form is open', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/C');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].answer(listing('/home/ecs', ['Code', 'Docs']));
    await settle();
    list.type('/home/ecs/Code/');
    await vi.advanceTimersByTimeAsync(300);
    calls[1].answer(listing('/home/ecs/Code', ['shop']));
    await settle();
    list.type('/home/ecs/D');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(2);
    expect(list.suggestions).toEqual(['/home/ecs/Docs']);
  });

  it('shows a listing’s problem once, until the text changes, and does not ask again for that folder', async () => {
    const { calls, list } = core();
    list.type('/etc/p');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(403, 'setup.folder-outside-home'));
    await settle();
    expect(list.problem?.code).toBe('setup.folder-outside-home');
    list.type('/etc/pa');
    expect(list.problem).toBeUndefined();
    await vi.advanceTimersByTimeAsync(300);
    // The same folder failed already: no listing for each keystroke.
    expect(calls).toHaveLength(1);
    list.type('/srv/');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(2);
  });

  it('waits out a 429’s Retry-After before listing again', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/a/');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(429, 'setup.rate-limited', 2));
    await settle();
    expect(list.problem?.code).toBe('setup.rate-limited');
    expect(list.wait.left).toBe(2);
    list.type('/home/ecs/b/');
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(calls).toHaveLength(2);
    expect(calls[1].path).toBe('/home/ecs/b');
  });

  it('shows no problem for a lost answer as a refusal, but says no answer came', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/a/');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(new TypeError('Failed to fetch'));
    await settle();
    expect(list.problem?.title).toMatch(/No answer/);
  });
});

describe('FolderList, home first', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks for home once when it fails, not for each keystroke under ~/', async () => {
    const { calls, list } = core();
    list.type('~/Co');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(503, 'ssh.unreachable'));
    await vi.advanceTimersByTimeAsync(0);
    expect(list.problem?.code).toBe('ssh.unreachable');
    list.type('~/Cod');
    await vi.advanceTimersByTimeAsync(300);
    list.type('~/Code/');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(1);
  });
});

describe('FolderList, follow-ups', () => {
  it('clears a 429’s problem when the listing for the text then succeeds', async () => {
    const { calls, list } = core();
    list.type('/home/ecs/a/');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(429, 'setup.rate-limited', 1));
    await settle();
    expect(list.problem?.code).toBe('setup.rate-limited');
    await vi.advanceTimersByTimeAsync(1100);
    expect(calls).toHaveLength(2);
    calls[1].answer(listing('/home/ecs/a', ['x']));
    await settle();
    expect(list.problem).toBeUndefined();
    expect(list.suggestions).toEqual(['/home/ecs/a/x']);
  });

  it('treats an ssh failure as the whole machine failing: no listing for the next segment', async () => {
    const { calls, list } = core();
    list.type('/srv/a');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(403, 'ssh.auth-failed'));
    await settle();
    expect(list.problem?.code).toBe('ssh.auth-failed');
    expect(list.down).toBe(true);
    list.type('/srv/app/');
    await vi.advanceTimersByTimeAsync(300);
    list.type('/srv/app/web/');
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(1);
    // Shown once: typing does not clear it or show another.
    expect(list.problem?.code).toBe('ssh.auth-failed');
  });

  it('asks again only when told to, or after the machine changes', async () => {
    const { calls, list, setServer } = core();
    list.type('/srv/a');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(503, 'ssh.unreachable'));
    await settle();
    list.retry();
    expect(list.down).toBe(false);
    expect(list.problem).toBeUndefined();
    expect(calls).toHaveLength(2);
    calls[1].fail(refused(409, 'ssh.host-key-changed'));
    await settle();
    expect(list.down).toBe(true);
    setServer('other');
    list.reset();
    expect(list.down).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(3);
  });

  it('does not treat other refusals as the machine failing', async () => {
    const { calls, list } = core();
    list.type('/etc/p');
    await vi.advanceTimersByTimeAsync(300);
    calls[0].fail(refused(403, 'setup.folder-outside-home'));
    await settle();
    expect(list.down).toBe(false);
  });
});
