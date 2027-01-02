import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { whileShown } from './shown.js';

let page: EventTarget & { visibilityState: DocumentVisibilityState };
function show(state: DocumentVisibilityState) {
  page.visibilityState = state;
  page.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  page = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
  });
  vi.stubGlobal('document', page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('runs again and again while the page is in view', () => {
  const run = vi.fn();
  const stop = whileShown(run, 1000);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(3000);
  expect(run).toHaveBeenCalledTimes(3);
  stop();
  show('visible');
  vi.advanceTimersByTime(3000);
  expect(run).toHaveBeenCalledTimes(3);
});

it('doesn’t while it is hidden, and counts anew once it is shown again', () => {
  const run = vi.fn();
  whileShown(run, 1000);
  vi.advanceTimersByTime(900);
  show('hidden');
  vi.advanceTimersByTime(5000);
  expect(run).not.toHaveBeenCalled();
  show('visible');
  vi.advanceTimersByTime(999);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(run).toHaveBeenCalledOnce();
});

it('begins only once a page that opened hidden is shown', () => {
  page.visibilityState = 'hidden';
  const run = vi.fn();
  whileShown(run, 1000);
  vi.advanceTimersByTime(5000);
  expect(run).not.toHaveBeenCalled();
});
