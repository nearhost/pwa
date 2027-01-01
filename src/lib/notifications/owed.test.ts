import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import { owing } from './owed.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const pass = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
const answer = (status: number, retryAfter?: number) =>
  new ApiError(status, { error: 'x', title: 'x', status, code: 'x' as never }, retryAfter);

describe('what the core has still to be told', () => {
  it('is told again after ever longer waits, up to 5 minutes', () => {
    const tell = vi.fn();
    const debt = owing(tell);
    for (const [i, wait] of [1, 2, 5, 10, 30, 60, 300, 300].entries()) {
      debt.owe(new Error('no answer'));
      pass(wait - 0.001);
      expect(tell).toHaveBeenCalledTimes(i);
      pass(0.001);
      expect(tell).toHaveBeenCalledTimes(i + 1);
    }
    pass(3600);
    expect(tell).toHaveBeenCalledTimes(8);
  });

  it('is told once, by the last of the failures', () => {
    const tell = vi.fn();
    const debt = owing(tell);
    debt.owe(answer(500));
    debt.owe(answer(500));
    pass(1.5);
    expect(tell).not.toHaveBeenCalled();
    pass(3600);
    expect(tell).toHaveBeenCalledOnce();
  });

  it('is told no more once it is settled, and begins anew after that', () => {
    const tell = vi.fn();
    const debt = owing(tell);
    expect(debt.owed).toBe(false);
    for (let i = 0; i < 5; i++) debt.owe(answer(500));
    expect(debt.owed).toBe(true);
    debt.settled();
    expect(debt.owed).toBe(false);
    pass(3600);
    expect(tell).not.toHaveBeenCalled();
    debt.owe(answer(500));
    pass(1);
    expect(tell).toHaveBeenCalledOnce();
  });

  it.each([
    [429, 20, 20],
    [429, 9000, 300],
    [429, undefined, 1],
    [503, 0, 1],
    [408, undefined, 1],
  ])('waits after a %d with Retry-After %s for %d s', (status, retryAfter, wait) => {
    const tell = vi.fn();
    owing(tell).owe(answer(status, retryAfter));
    pass(wait - 0.001);
    expect(tell).not.toHaveBeenCalled();
    pass(0.001);
    expect(tell).toHaveBeenCalledOnce();
  });

  it('is owed still, but not told by itself, after a refusal or where that is said', () => {
    const tell = vi.fn();
    const debt = owing(tell);
    debt.owe(answer(500));
    debt.owe(answer(400));
    expect(debt.owed).toBe(true);
    pass(3600);
    debt.owe(new Error('close the app'), false);
    expect(debt.owed).toBe(true);
    pass(3600);
    expect(tell).not.toHaveBeenCalled();
  });
});
