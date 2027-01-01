import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Loads } from './loads.svelte.js';

const MB = 1_000_000;
const minute = 60_000;

/**
 * Pictures over one link that all requests share, which say nothing until they are whole. A size
 * of Infinity never answers. Every address loaded is in asked, with when.
 */
function link(sizes: number[], speed = MB) {
  const loads = new Loads();
  const srcs = sizes.map((_, i) => `/${i + 1}?v=1`);
  const asked: { src: string; at: number }[] = [];
  const got = new Map<string, number>();
  let [aborted, most] = [0, 0];
  const step = 100;
  const start = performance.now();
  const now = () => performance.now() - start;

  function look() {
    const on = srcs.filter((src) => loads.get(src).phase === 'loading');
    const addresses = on.map((src) => loads.address(src));
    for (const a of [...got.keys()]) {
      if (addresses.includes(a)) continue;
      got.delete(a);
      aborted++;
    }
    for (const [i, a] of addresses.entries()) {
      if (got.has(a)) continue;
      got.set(a, 0);
      asked.push({ src: on[i], at: now() });
    }
    most = Math.max(most, on.length);
    return on;
  }

  function run(ms: number) {
    for (let t = 0; t < ms; t += step) {
      const moving = look().filter((src) => sizes[srcs.indexOf(src)] !== Infinity);
      vi.advanceTimersByTime(step);
      for (const src of moving) {
        const a = loads.address(src);
        if (!got.has(a)) continue;
        got.set(a, got.get(a)! + (speed * step) / 1000 / moving.length);
        if (got.get(a)! < sizes[srcs.indexOf(src)]) continue;
        got.delete(a);
        loads.ready(src);
      }
    }
    look();
  }
  const loaded = () => srcs.filter((src) => loads.get(src).phase === 'loaded').length;
  const of = (src: string) => asked.filter((r) => r.src === src).map((r) => r.at);
  loads.want(srcs);
  return { loads, srcs, asked, of, run, loaded, aborted: () => aborted, most: () => most };
}

const many = (n: number, size: number) => Array.from({ length: n }, () => size);

describe('Loads', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('loads sixteen pictures over a slow link and throws none of them away', () => {
    const l = link(many(16, 5 * MB));
    l.run(90_000);
    expect(l.loaded()).toBe(16);
    expect(l.aborted()).toBe(0);
    expect(l.asked).toHaveLength(16);
  });

  it('loads them all in the end when eight can’t be whole within a minute', () => {
    const l = link(many(16, 30 * MB));
    l.run(minute);
    expect(l.loaded()).toBe(0);
    l.run(39 * minute);
    expect(l.loaded()).toBe(16);
    expect(l.aborted()).toBeGreaterThan(0);
    expect(l.most()).toBe(8);
  });

  it('gets past files that never answer, and asks for those less and less', () => {
    const l = link([...many(12, Infinity), MB, MB]);
    l.run(2 * minute);
    expect(l.loaded()).toBe(2);
    l.run(8 * minute);
    // A file runs for 1, 2, then 4 minutes before it gives up: a fifth request is after 15.
    for (const src of l.srcs.slice(0, 12)) expect(l.of(src).length).toBeLessThanOrEqual(4);
    const within = (from: number, to: number) =>
      l.asked.filter(({ at }) => at >= from * minute && at < to * minute).length;
    expect(within(5, 10)).toBeLessThan(within(0, 5) / 2);
    l.run(20 * minute);
    expect(within(20, 30)).toBeLessThanOrEqual(within(5, 10));
    expect(l.most()).toBe(8);
  });

  it('asks for nothing and has no timer while hidden, and starts the minute afresh after', () => {
    const l = link(many(12, Infinity));
    l.run(50_000);
    expect(l.asked).toHaveLength(8);
    l.loads.show(false);
    expect(vi.getTimerCount()).toBe(0);
    l.run(10 * minute);
    expect(l.asked).toHaveLength(8);
    l.loads.show(true);
    l.run(minute - 1000);
    expect(l.asked).toHaveLength(8);
    l.run(2000);
    expect(l.asked).toHaveLength(12);
    expect(l.aborted()).toBe(4);
  });

  it('asks afresh for a few that never answer, less and less', () => {
    const l = link(many(3, Infinity));
    l.run(119_000);
    expect(l.asked).toHaveLength(3);
    l.run(2000);
    expect(l.asked).toHaveLength(6);
    expect(l.loads.address(l.srcs[0])).toMatch(/attempt=1$/);
    l.run(238_000);
    expect(l.asked).toHaveLength(6);
    l.run(3000);
    expect(l.asked).toHaveLength(9);
  });

  it('leaves them all for a minute after one shows progress', () => {
    const l = link(many(9, Infinity));
    l.run(50_000);
    l.loads.moved(l.srcs[7]);
    l.run(minute - 1000);
    expect(l.asked).toHaveLength(8);
    l.run(2000);
    expect(l.asked).toHaveLength(9);
  });

  it('gives a file its first minute again as the app is back with the core', () => {
    const l = link(many(9, Infinity));
    const [first] = l.srcs;
    // It gave up after a minute, and would now have two.
    l.run(70_000);
    expect(l.loads.get(first).phase).toBe('idle');
    l.loads.restart(true);
    l.run(minute - 1000);
    expect(l.loads.get(first).phase).toBe('loading');
    l.run(2000);
    expect(l.loads.get(first).phase).toBe('idle');
  });
});

describe('a file that breaks after it seemed to be here', () => {
  const src = '/1?v=1';
  let heads = 0;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    heads = 0;
    vi.stubGlobal('fetch', () => {
      heads++;
      return Promise.resolve({ status: 200 });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  // A browser can tell that it has its place (seeked, suspend) just before the request for the
  // rest of it breaks.
  const breaks = async (loads: Loads) => {
    loads.ready(src);
    vi.advanceTimersByTime(50);
    await loads.fail(src, 2);
  };

  it('is loaded once more by itself, and not again and again', async () => {
    const loads = new Loads();
    loads.want([src]);
    await breaks(loads);
    expect(loads.get(src)).toMatchObject({ phase: 'loading', attempt: 1 });
    await breaks(loads);
    expect(loads.get(src)).toMatchObject({ phase: 'failed', status: 200 });
    expect(heads).toBe(2);
    loads.stop();
  });

  it('has another go when it had been good for a while, told of or not since', async () => {
    const loads = new Loads();
    loads.want([src]);
    await breaks(loads);
    loads.ready(src);
    vi.advanceTimersByTime(20_000);
    // Each place it goes to says so again.
    await breaks(loads);
    expect(loads.get(src)).toMatchObject({ phase: 'loading', attempt: 2 });
    await breaks(loads);
    expect(loads.get(src).phase).toBe('failed');
    loads.stop();
  });

  it('has another go when it is asked for', async () => {
    const loads = new Loads();
    loads.want([src]);
    await breaks(loads);
    await breaks(loads);
    loads.retry(src);
    await breaks(loads);
    expect(loads.get(src).phase).toBe('loading');
    loads.stop();
  });

  it.each([
    ['was good, and has no code', true, undefined, 'broke'],
    ['was good, and isn’t supported', true, 4, 'broke'],
    ['was good, and can’t be decoded', true, 3, 'undecodable'],
    ['never was good, and broke off', false, 2, 'broke'],
    ['never was good, and has no code', false, undefined, undefined],
    ['never was good, and isn’t supported', false, 4, undefined],
    ['never was good, and can’t be decoded', false, 3, 'undecodable'],
  ])('one that %s: its fault is known as far as it can be', async (_, good, code, fault) => {
    const loads = new Loads();
    loads.want([src]);
    for (let i = 0; i < 2 && loads.get(src).phase === 'loading'; i++) {
      if (good) loads.ready(src);
      await loads.fail(src, code);
    }
    expect(loads.get(src)).toMatchObject({ phase: 'failed', status: 200 });
    expect(loads.get(src).fault).toBe(fault);
    loads.stop();
  });

  it('has two fresh goes when it is asked for, though it never was good', async () => {
    const loads = new Loads();
    loads.want([src]);
    await loads.fail(src, 4);
    await loads.fail(src, 4);
    expect(loads.get(src).phase).toBe('failed');
    loads.retry(src);
    expect(loads.get(src)).toMatchObject({ phase: 'loading', attempt: 2, second: false });
    await loads.fail(src, 4);
    expect(loads.get(src)).toMatchObject({ phase: 'loading', attempt: 3, second: true });
    await loads.fail(src, 4);
    expect(loads.get(src).phase).toBe('failed');
    // What it is found to be now is what counts.
    loads.retry(src);
    await loads.fail(src, 3);
    expect(loads.get(src)).toMatchObject({ phase: 'failed', fault: 'undecodable' });
    loads.stop();
  });

  it('that was read and has nothing to show can’t be decoded', () => {
    const loads = new Loads();
    loads.want([src]);
    loads.undecodable(src);
    expect(loads.get(src)).toMatchObject({ phase: 'failed', status: 200, fault: 'undecodable' });
    loads.stop();
  });

  it('is still known to have been good once it is asked for again', async () => {
    const loads = new Loads();
    loads.want([src]);
    await breaks(loads);
    await breaks(loads);
    loads.retry(src);
    await loads.fail(src, 4);
    await loads.fail(src, 4);
    expect(loads.get(src)).toMatchObject({ phase: 'failed', fault: 'broke' });
    // The same address in another set is another file.
    loads.keep([]);
    loads.want([]);
    loads.want([src]);
    await loads.fail(src, 4);
    await loads.fail(src, 4);
    expect(loads.get(src)).toMatchObject({ phase: 'failed', fault: undefined });
    loads.stop();
  });

  it('waits for its second load until the page is seen', async () => {
    const loads = new Loads();
    loads.want([src]);
    loads.show(false);
    await breaks(loads);
    expect(loads.get(src)).toMatchObject({ phase: 'idle', second: true });
    vi.advanceTimersByTime(60_000);
    expect(loads.has(src)).toBe(false);
    loads.show(true);
    expect(loads.get(src)).toMatchObject({ phase: 'loading', attempt: 1, second: true });
    await breaks(loads);
    expect(loads.get(src).phase).toBe('failed');
    expect(heads).toBe(2);
    loads.stop();
  });
});
