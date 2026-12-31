import { describe, expect, it } from 'vitest';
import {
  ahead,
  clock,
  gridOf,
  nextLoads,
  settleAfter,
  settledCount,
  tileRatio,
  keptTop,
  nextLook,
  stallAfter,
  type Running,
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

describe('nextLoads', () => {
  const run = (src: string, started = 0, over: Partial<Running> = {}): Running => ({
    src,
    started,
    moved: started,
    ...over,
  });
  const wait = (...all: string[]) => all.map((src) => ({ src }));
  const nothing = { start: [], stop: [], giveUp: [] };

  it('starts the most urgent, up to four', () => {
    expect(nextLoads([], wait('a', 'b', 'c', 'd', 'e'), 0).start).toEqual(['a', 'b', 'c', 'd']);
    expect(
      nextLoads(
        ['a', 'b', 'c'].map((s) => run(s)),
        wait('d', 'e'),
        1,
      ).start,
    ).toEqual(['d']);
  });

  const four = ['a', 'b', 'c', 'd'].map((s) => run(s));

  it('leaves what runs alone while it makes progress', () => {
    expect(nextLoads(four, wait('e'), stallAfter - 1)).toEqual(nothing);
    const moving = four.map((r) => ({ ...r, moved: 50_000 }));
    expect(nextLoads(moving, wait('e'), 50_001)).toEqual(nothing);
  });

  it('starts another beside each that has stalled, which goes on', () => {
    const now = stallAfter;
    expect(nextLoads(four, wait('e', 'f'), now)).toEqual({ ...nothing, start: ['e', 'f'] });
    const one = [{ ...four[0] }, ...four.slice(1).map((r) => ({ ...r, moved: 5000 }))];
    expect(nextLoads(one, wait('e', 'f'), now).start).toEqual(['e']);
  });

  const eight = [...four, ...['e', 'f', 'g', 'h'].map((s) => run(s, stallAfter))];

  it('with eight running, has the longest one give up for each that waits', () => {
    const now = 2 * stallAfter;
    expect(nextLoads(eight, wait('i', 'j'), now)).toEqual({
      ...nothing,
      start: ['i', 'j'],
      giveUp: ['a', 'b'],
    });
    expect(nextLoads(eight, [], now)).toEqual(nothing);
    // Whatever waits, those started with it are four.
    const many = wait('i', 'j', 'k', 'l', 'm', 'n');
    expect(nextLoads(eight, many, now).giveUp).toEqual(['a', 'b', 'c', 'd']);
  });

  it('has none give up for one that has just done so itself', () => {
    const now = 2 * stallAfter;
    const waiting = [{ src: 'z', gaveUp: now - 1 }];
    expect(nextLoads(eight, waiting, now)).toEqual(nothing);
    expect(nextLoads(eight, waiting, now + stallAfter).giveUp).toEqual(['a']);
    expect(nextLoads(eight.slice(1), waiting, now).start).toEqual(['z']);
  });

  it('never stops a question or a sound', () => {
    const fixed = eight.map((r) => ({ ...r, fixed: r.src !== 'c' }));
    const now = 2 * stallAfter;
    expect(nextLoads(fixed, wait('i', 'j'), now)).toEqual({
      ...nothing,
      start: ['i'],
      giveUp: ['c'],
    });
  });

  it('makes room for a sound that plays, by the last started', () => {
    const running = four.map((r, i) => ({ ...r, started: i }));
    expect(nextLoads(running, wait('e'), 10, 1)).toEqual({ ...nothing, stop: ['d'] });
    expect(nextLoads(running.slice(1), wait('e'), 10, 1)).toEqual(nothing);
  });

  it('is to be asked again when the next one stalls or may go again', () => {
    expect(nextLook(four, [], 5)).toBeUndefined();
    expect(nextLook(four, wait('e'), 5)).toBe(stallAfter);
    expect(nextLook(eight, wait('i'), stallAfter)).toBe(2 * stallAfter);
    expect(nextLook(four, [{ src: 'z', gaveUp: 500 }], stallAfter)).toBe(stallAfter + 500);
    expect(nextLook(four, wait('e'), stallAfter)).toBeUndefined();
  });
});

describe('keptTop', () => {
  it('keeps a tile where it was, or the same part of one that is half gone', () => {
    expect(keptTop(120, 200, 400)).toBe(120);
    expect(keptTop(-50, 200, 200)).toBe(-50);
    expect(keptTop(-300, 600, 200)).toBe(-100);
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
