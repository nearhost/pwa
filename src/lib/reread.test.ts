import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rereads } from './reread.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('reading again', () => {
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const reader = (isLive = () => true) => {
    const answers: ((ok: boolean) => void)[] = [];
    const read = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)));
    return { read, answers, again: rereads(read, isLive) };
  };

  it('reads once for all that ask together', async () => {
    const { read, again } = reader();
    again.ask();
    await pass(50);
    again.ask();
    again.ask();
    await pass(1000);
    expect(read).toHaveBeenCalledOnce();
  });

  it('is not put off by more that ask', async () => {
    const { read, again } = reader();
    for (let i = 0; i < 10; i++) {
      again.ask();
      await pass(50);
    }
    expect(read).toHaveBeenCalled();
  });

  it('reads once more for those that ask while it reads, as its answer may be older', async () => {
    const { read, answers, again } = reader();
    again.ask();
    await pass(1000);
    again.ask();
    again.ask();
    await pass(1000);
    expect(read).toHaveBeenCalledOnce();
    answers[0](true);
    await pass(1000);
    expect(read).toHaveBeenCalledTimes(2);
    answers[1](true);
    await pass(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('tries again after one that failed, later each time, until one doesn’t', async () => {
    const { read, answers, again } = reader();
    again.ask(0);
    await pass(0);
    expect(read).toHaveBeenCalledOnce();
    for (const [i, wait] of [1000, 2000, 5000, 10_000, 10_000].entries()) {
      answers[i](false);
      await pass(wait - 1);
      expect(read).toHaveBeenCalledTimes(i + 1);
      await pass(1);
      expect(read).toHaveBeenCalledTimes(i + 2);
    }
    answers[5](true);
    await pass(60_000);
    expect(read).toHaveBeenCalledTimes(6);
  });

  it('takes one that throws for a failure', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue(true);
    rereads(read, () => true).ask(0);
    await pass(1000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('leaves it to the next stream once the connection is lost', async () => {
    const { read, answers, again } = reader(() => false);
    again.ask(0);
    await pass(0);
    expect(read).toHaveBeenCalledOnce();
    answers[0](false);
    await pass(60_000);
    expect(read).toHaveBeenCalledOnce();
  });

  it('reads no more once stopped', async () => {
    const { read, answers, again } = reader();
    again.ask(0);
    await pass(0);
    expect(read).toHaveBeenCalledOnce();
    again.ask();
    again.stop();
    answers[0](false);
    again.ask();
    await pass(60_000);
    expect(read).toHaveBeenCalledOnce();
  });
});
