import { describe, expect, it } from 'vitest';
import {
  ahead,
  allowance,
  clock,
  fitted,
  gridOf,
  nextLoads,
  settleAfter,
  settledCount,
  tileRatio,
  keptTop,
  lastPlace,
  nextLook,
  quietFor,
  stallAfter,
  type Queue,
  type Running,
  thumbRatio,
} from './layout.js';

describe('tileRatio', () => {
  it.each([
    [1600, 900, 16 / 9],
    [1000, 1000, 1],
    [8000, 1000, 3],
    [500, 5000, 0.5],
    [0, 0, 16 / 9],
    [0, 300, 16 / 9],
    [NaN, NaN, 16 / 9],
  ])('%d by %d is %d', (width, height, ratio) => {
    expect(tileRatio(width, height)).toBeCloseTo(ratio);
  });
});

describe('settledCount', () => {
  const known = { ratio: 1, failed: false, waited: 0 };
  const waiting = { failed: false, waited: settleAfter - 1 };

  it('is every tile once all have a ratio', () => {
    expect(settledCount([])).toBe(0);
    expect(settledCount([known, known, known])).toBe(3);
  });

  it('is held back by one that waits, though the next has loaded', () => {
    expect(settledCount([known, waiting, known])).toBe(1);
    expect(settledCount([waiting, known])).toBe(0);
  });

  it('is not held back by one that failed or has waited long enough', () => {
    expect(settleAfter).toBe(1500);
    expect(settledCount([known, { failed: true, waited: 0 }, known])).toBe(3);
    expect(settledCount([known, { failed: false, waited: 1500 }, known])).toBe(3);
  });
});

describe('settledCount, once some have their places', () => {
  it('never drops a tile that has one, whatever is before it now', () => {
    const waiting = { failed: false, waited: 0 };
    const placed = { ratio: 1, failed: false, waited: 0, placed: true };
    expect(settledCount([waiting, placed, waiting, placed, waiting])).toBe(4);
    expect(settledCount([placed, waiting])).toBe(1);
  });
});

describe('gridOf', () => {
  it('is one column where two tiles would be small', () => {
    expect(gridOf(288)).toEqual({ across: 1, height: 162 });
    expect(gridOf(358).across).toBe(1);
    expect(gridOf(639).across).toBe(1);
  });

  it('is rows that 16:9 tiles fill otherwise, as in the canvas', () => {
    const { across, height } = gridOf(1146);
    expect(across).toBe(3);
    expect(Math.round(height)).toBe(209);
    expect(gridOf(772).across).toBe(2);
    for (let width = 640; width < 2600; width++) {
      const { across, height } = gridOf(width);
      expect(across).toBeGreaterThan(1);
      expect(height).toBeGreaterThanOrEqual(170);
      expect(height).toBeLessThan(280);
      expect(across * Math.floor((height * 16) / 9) + (across - 1) * 16).toBeLessThanOrEqual(width);
      // The widest tile fits too.
      expect(height * 3).toBeLessThanOrEqual(width);
    }
  });
});

describe('ahead', () => {
  it('is as many tiles as the room holds, a row at a time, and four at most', () => {
    expect(ahead(0, 300, 1)).toBe(0);
    expect(ahead(-50, 300, 1)).toBe(0);
    expect(ahead(10, 300, 1)).toBe(1);
    expect(ahead(301, 300, 1)).toBe(2);
    expect(ahead(10, 300, 3)).toBe(3);
    expect(ahead(5000, 300, 1)).toBe(4);
  });
});

describe('allowance', () => {
  it('is a minute, and twice as long each time a file gives up', () => {
    expect([0, 1, 2, 3].map(allowance)).toEqual([60_000, 120_000, 240_000, 480_000]);
  });
});

describe('nextLoads', () => {
  const run = (src: string, started = 0, over: Partial<Running> = {}): Running => ({
    src,
    started,
    moved: started,
    allowed: allowance(0),
    ...over,
  });
  const queue = (running: Running[], waiting: string, over: Partial<Queue> = {}): Queue => ({
    running,
    waiting: waiting.split(''),
    quietSince: 0,
    visible: true,
    ...over,
  });
  const nothing = { start: [], stop: [], giveUp: [] };
  const four = [...'abcd'].map((s) => run(s));
  const eight = [...four, ...[...'efgh'].map((s) => run(s, stallAfter))];

  it('starts the most urgent, up to four', () => {
    expect(nextLoads(queue([], 'abcde'), 0).start).toEqual(['a', 'b', 'c', 'd']);
    expect(nextLoads(queue(four.slice(1), 'ef'), 1).start).toEqual(['e']);
  });

  it('starts another beside each that has shown no progress for 20 s, which goes on', () => {
    expect(stallAfter).toBe(20_000);
    expect(nextLoads(queue(four, 'e'), stallAfter - 1)).toEqual(nothing);
    expect(nextLoads(queue(four, 'ef'), stallAfter)).toEqual({ ...nothing, start: ['e', 'f'] });
    const one = four.map((r, i) => ({ ...r, moved: i === 0 ? 0 : 5000 }));
    expect(nextLoads(queue(one, 'ef'), stallAfter).start).toEqual(['e']);
  });

  it('has none give up before a minute, its own and one without anything from any', () => {
    expect(quietFor).toBe(60_000);
    expect(nextLoads(queue(eight, 'ij'), 59_999)).toEqual(nothing);
    const out = { ...nothing, start: ['i', 'j'], giveUp: ['a', 'b'] };
    expect(nextLoads(queue(eight, 'ij'), 60_000)).toEqual(out);
    // Those that have run for less stay, whatever waits.
    expect(nextLoads(queue(eight, 'ijklmn'), 60_000).giveUp).toEqual(['a', 'b', 'c', 'd']);
    expect(nextLoads(queue(eight, 'ij', { quietSince: 1 }), 60_000)).toEqual(nothing);
    expect(nextLoads(queue(eight, 'ij', { quietSince: 1 }), 60_001)).toEqual(out);
  });

  it('has none give up unless eight run, files wait and the page is visible', () => {
    expect(nextLoads(queue(eight.slice(1), 'i'), 60_000)).toEqual({ ...nothing, start: ['i'] });
    expect(nextLoads(queue(eight, ''), 60_000)).toEqual(nothing);
    expect(nextLoads(queue(eight.slice(1), ''), 119_999)).toEqual(nothing);
    expect(nextLoads(queue(eight, 'i', { visible: false }), 60_000)).toEqual(nothing);
  });

  it('starts one afresh after twice its allowance when nothing waits', () => {
    const three = four.slice(1);
    const again = { ...nothing, start: ['b', 'c', 'd'], giveUp: ['b', 'c', 'd'] };
    expect(nextLoads(queue(three, ''), 119_999)).toEqual(nothing);
    expect(nextLoads(queue(three, ''), 120_000)).toEqual(again);
    // Not while something comes of any, nor while the page is hidden.
    expect(nextLoads(queue(three, '', { quietSince: 60_001 }), 120_000)).toEqual(nothing);
    expect(nextLoads(queue(three, '', { visible: false }), 120_000)).toEqual(nothing);
    const longer = three.map((r) => ({ ...r, allowed: allowance(1) }));
    expect(nextLoads(queue(longer, ''), 239_999)).toEqual(nothing);
    expect(nextLoads(queue(longer, ''), 240_000)).toEqual(again);
    // Four at once still, and never a question or a sound.
    expect(nextLoads(queue(eight, ''), 140_000).start).toEqual(['a', 'b', 'c', 'd']);
    const fixed = three.map((r) => ({ ...r, fixed: true }));
    expect(nextLoads(queue(fixed, ''), 120_000)).toEqual(nothing);
    expect(nextLook(queue(three, ''), stallAfter)).toBe(120_000);
    expect(nextLook(queue(three, '', { quietSince: 90_000 }), stallAfter)).toBe(150_000);
  });

  it('starts nothing while the page is hidden', () => {
    expect(nextLoads(queue([], 'ab', { visible: false }), 0)).toEqual(nothing);
    expect(nextLoads(queue(four, 'e', { visible: false }), stallAfter)).toEqual(nothing);
  });

  it('gives one that gave up before longer', () => {
    const longer = eight.map((r) => (r.src === 'a' ? { ...r, allowed: allowance(1) } : r));
    expect(nextLoads(queue(longer, 'i'), 60_000).giveUp).toEqual(['b']);
    expect(nextLoads(queue(longer, 'i'), 120_000).giveUp).toEqual(['a']);
  });

  it('has a stalled one give up before one that is progressing, though that ran longer', () => {
    const moving = eight.map((r) => (r.src === 'a' ? { ...r, moved: 75_000 } : r));
    expect(nextLoads(queue(moving, 'i'), 80_000).giveUp).toEqual(['b']);
  });

  it('never stops a question or a sound', () => {
    const fixed = eight.map((r) => ({ ...r, fixed: r.src !== 'c' }));
    expect(nextLoads(queue(fixed, 'ij'), 60_000)).toEqual({
      ...nothing,
      start: ['i'],
      giveUp: ['c'],
    });
  });

  it('makes room for a sound that plays, by the last started', () => {
    const running = four.map((r, i) => ({ ...r, started: i }));
    expect(nextLoads(queue(running, 'e', { sounds: 1 }), 10)).toEqual({ ...nothing, stop: ['d'] });
    expect(nextLoads(queue(running.slice(1), 'e', { sounds: 1 }), 10)).toEqual(nothing);
  });

  it('is to be asked again when one stalls or may give up, and never while hidden', () => {
    expect(nextLook(queue([], ''), 5)).toBeUndefined();
    expect(nextLook(queue(four, 'e'), 5)).toBe(stallAfter);
    expect(nextLook(queue(four, 'e', { visible: false }), 5)).toBeUndefined();
    expect(nextLook(queue(eight, 'i'), stallAfter)).toBe(2 * stallAfter);
    expect(nextLook(queue(eight, 'i'), 2 * stallAfter)).toBe(60_000);
    expect(nextLook(queue(eight, 'i', { quietSince: 30_000 }), 60_000)).toBe(90_000);
    // Four run, so none has to give up.
    expect(nextLook(queue(four, 'e'), stallAfter)).toBeUndefined();
  });
});

describe('keptTop', () => {
  it('keeps a tile where it was, or the same part of one that is half gone', () => {
    expect(keptTop(120, 200, 400)).toBe(120);
    expect(keptTop(-50, 200, 200)).toBe(-50);
    expect(keptTop(-300, 600, 200)).toBe(-100);
  });
});

describe('lastPlace', () => {
  it('is just before the end, and never before the start', () => {
    expect(lastPlace(3)).toBeCloseTo(2.9);
    expect(lastPlace(0.05)).toBe(0);
  });
});

describe('clock', () => {
  it.each([
    [0, '0:00'],
    [3, '0:03'],
    [23.6, '0:24'],
    [59.7, '1:00'],
    [605, '10:05'],
    [3723, '1:02:03'],
  ])('%d seconds is %s', (seconds, text) => {
    expect(clock(seconds)).toBe(text);
  });

  it('is empty for a length that isn’t known', () => {
    expect(clock(Infinity)).toBe('');
    expect(clock(NaN)).toBe('');
    expect(clock(undefined)).toBe('');
  });
});

describe('fitted', () => {
  const room = { width: 800, height: 400 };
  it('is all there, in its own shape', () => {
    expect(fitted({ width: 1600, height: 400 }, room, false)).toEqual({ width: 800, height: 200 });
    expect(fitted({ width: 400, height: 1600 }, room, true)).toEqual({ width: 100, height: 400 });
  });
  it('is no larger than it is, unless it may grow', () => {
    const small = { width: 40, height: 20 };
    expect(fitted(small, room, false)).toEqual(small);
    expect(fitted(small, room, true)).toEqual({ width: 800, height: 400 });
  });
  it('is 16:9 until its size is known, and nothing without room', () => {
    for (const size of [undefined, { width: 0, height: 0 }])
      expect(fitted(size, { width: 1600, height: 900 }, false)).toEqual({
        width: 1600,
        height: 900,
      });
    expect(fitted(undefined, { width: -176, height: 0 }, true).width).toBeCloseTo(0);
  });
});

it('a small picture has the shape of its file, and a sound is square', () => {
  expect(thumbRatio('video', { width: 180, height: 390 })).toBe(0.5);
  expect(thumbRatio('image', undefined)).toBeCloseTo(16 / 9);
  expect(thumbRatio('audio', undefined)).toBe(1);
});
