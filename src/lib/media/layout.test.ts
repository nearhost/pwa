import { describe, expect, it } from 'vitest';
import { ahead, clock, gridOf, nextLoads, settleAfter, settledCount, tileRatio } from './layout.js';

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
  it('starts the most urgent, up to the most there may be', () => {
    expect(nextLoads([], ['a', 'b', 'c'], 2)).toEqual(['a', 'b']);
  });

  it('keeps what has started while it is wanted, whatever is more urgent now', () => {
    expect(nextLoads(['c', 'd'], ['a', 'c', 'd'], 2)).toEqual(['c', 'd']);
    expect(nextLoads(['c', 'd'], ['a', 'b', 'd'], 2)).toEqual(['d', 'a']);
  });

  it('drops the last started when fewer may load', () => {
    expect(nextLoads(['a', 'b'], ['a', 'b', 'c'], 1)).toEqual(['a']);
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
