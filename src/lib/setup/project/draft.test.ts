import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import type { Draft, NamesResult, Problem } from '#lib/api/types.js';
import { DraftState, NamesCheck } from './draft.svelte.js';

type Sent = {
  path: string;
  body: unknown;
  answer: (v: unknown) => void;
  fail: (e: unknown) => void;
};

function core() {
  const sent: Sent[] = [];
  const client = {
    send(_method: string, path: string, body: unknown) {
      return new Promise((answer, fail) => sent.push({ path, body, answer, fail }));
    },
  };
  return { sent, client: () => client as never };
}

const draft = (path: string, extra: Partial<Draft> = {}): Draft => ({
  name: path.split('/').at(-1)!,
  alias: `${path.split('/').at(-1)}.test`,
  path,
  routes: [{ port: 3000, role: 'web', hosts: [] }],
  suggestedPresets: [],
  nearhostrc: { found: false },
  needsApproval: [],
  advice: [],
  notes: [],
  registryQuestion: false,
  ...extra,
});

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('DraftState', () => {
  it('works out the folder, busy until the answer', async () => {
    const { sent, client } = core();
    const state = new DraftState(client);
    const done = state.detect('local', '/home/ecs/shop');
    expect(state.busy).toBe(true);
    expect(state.folder).toBe('/home/ecs/shop');
    expect(sent[0]).toMatchObject({
      path: '/v1/setup/detect',
      body: { server: 'local', path: '/home/ecs/shop' },
    });
    sent[0].answer(draft('/home/ecs/shop'));
    expect(await done).toMatchObject({ name: 'shop' });
    expect(state.busy).toBe(false);
    expect(state.draft?.name).toBe('shop');
  });

  it('sends the project being edited', () => {
    const { sent, client } = core();
    void new DraftState(client).detect('local', '/home/ecs/shop', 'shop');
    expect(sent[0].body).toEqual({ server: 'local', path: '/home/ecs/shop', project: 'shop' });
  });

  it('drops the answer for a folder looked at before the last', async () => {
    const { sent, client } = core();
    const state = new DraftState(client);
    const first = state.detect('local', '/home/ecs/a');
    void state.detect('local', '/home/ecs/b');
    sent[0].answer(draft('/home/ecs/a'));
    expect(await first).toBeUndefined();
    expect(state.draft).toBeUndefined();
    expect(state.busy).toBe(true);
    sent[1].answer(draft('/home/ecs/b'));
    await settle();
    expect(state.draft?.name).toBe('b');
  });

  it('keeps the problem and no draft when the folder cannot be read', async () => {
    const { sent, client } = core();
    const state = new DraftState(client);
    const done = state.detect('local', '/etc');
    const problem = { error: 'x', title: 'Outside', code: 'setup.folder-outside-home' } as Problem;
    sent[0].fail(new ApiError(403, problem));
    await done;
    expect(state.problem).toEqual(problem);
    expect(state.draft).toBeUndefined();
    expect(state.busy).toBe(false);
  });

  it('waits out a 429', async () => {
    const { sent, client } = core();
    const state = new DraftState(client);
    const done = state.detect('local', '/home/ecs/a');
    sent[0].fail(
      new ApiError(
        429,
        { error: 'x', title: 'Slow down', code: 'setup.rate-limited' } as Problem,
        3,
      ),
    );
    await done;
    expect(state.wait.left).toBe(3);
  });
});

describe('NamesCheck', () => {
  it('checks the name and alias 300 ms after the last change, and keeps what is wrong', async () => {
    const { sent, client } = core();
    const check = new NamesCheck(client);
    check.change('sho', 'sho.test');
    await vi.advanceTimersByTimeAsync(100);
    check.change('shop', 'shop.test');
    await vi.advanceTimersByTimeAsync(299);
    expect(sent).toHaveLength(0);
    expect(check.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent[0]).toMatchObject({
      path: '/v1/setup/names',
      body: { name: 'shop', alias: 'shop.test' },
    });
    const taken: NamesResult = {
      name: { level: 'error', code: 'setup.name-taken', title: 'Taken' },
    };
    sent[0].answer(taken);
    await settle();
    expect(check.result).toEqual(taken);
    expect(check.pending).toBe(false);
  });

  it('drops an answer for names changed since', async () => {
    const { sent, client } = core();
    const check = new NamesCheck(client);
    check.change('shop', 'shop.test');
    await vi.advanceTimersByTimeAsync(300);
    check.change('shop2', 'shop2.test');
    sent[0].answer({ name: { level: 'error', title: 'Taken' } });
    await settle();
    expect(check.result).toEqual({});
  });
});
