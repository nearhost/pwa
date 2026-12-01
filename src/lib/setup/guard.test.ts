import { describe, expect, it, vi } from 'vitest';
import { DiscardGate } from './guard.svelte.js';

function leaving(to = '/') {
  return { cancel: vi.fn(), to: { url: new URL(to, 'http://localhost') }, willUnload: false };
}

describe('DiscardGate', () => {
  it('lets a form without changes go', () => {
    const gate = new DiscardGate(() => false, vi.fn());
    const nav = leaving();
    gate.intercept(nav);
    expect(nav.cancel).not.toHaveBeenCalled();
    expect(gate.asking).toBe(false);
  });

  it('holds a form with changes and asks', () => {
    const gate = new DiscardGate(() => true, vi.fn());
    const nav = leaving('/servers');
    gate.intercept(nav);
    expect(nav.cancel).toHaveBeenCalledOnce();
    expect(gate.asking).toBe(true);
  });

  it('tells the form the moment it asks, and not when nothing is held', () => {
    const onask = vi.fn();
    const clean = new DiscardGate(() => false, vi.fn(), onask);
    clean.intercept(leaving());
    expect(onask).not.toHaveBeenCalled();
    const gate = new DiscardGate(() => true, vi.fn(), onask);
    gate.intercept(leaving());
    expect(onask).toHaveBeenCalledOnce();
  });

  it('keeps editing: asks no more and goes nowhere', () => {
    const go = vi.fn(() => Promise.resolve());
    const gate = new DiscardGate(() => true, go);
    gate.intercept(leaving());
    gate.keep();
    expect(gate.asking).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it('discards: goes where it was going, and is not asked again on the way', () => {
    const go = vi.fn(() => Promise.resolve());
    const gate = new DiscardGate(() => true, go);
    gate.intercept(leaving('/servers?x=1'));
    gate.discard();
    expect(gate.asking).toBe(false);
    expect(go).toHaveBeenCalledWith('/servers?x=1');
    const again = leaving('/servers?x=1');
    gate.intercept(again);
    expect(again.cancel).not.toHaveBeenCalled();
  });

  it('leaves a reload or a close to the browser, which asks in its own words', () => {
    const gate = new DiscardGate(() => true, vi.fn());
    const nav = { cancel: vi.fn(), to: null, willUnload: true };
    gate.intercept(nav);
    expect(nav.cancel).toHaveBeenCalledOnce();
    expect(gate.asking).toBe(false);
  });

  it('asks again on a later navigation once the discarded one has completed', async () => {
    const gate = new DiscardGate(
      () => true,
      () => Promise.resolve(),
    );
    gate.intercept(leaving('/a'));
    gate.discard();
    await Promise.resolve();
    await Promise.resolve();
    const later = leaving('/b');
    gate.intercept(later);
    expect(later.cancel).toHaveBeenCalledOnce();
    expect(gate.asking).toBe(true);
  });

  it('asks again after the discarded navigation failed', async () => {
    const gate = new DiscardGate(
      () => true,
      () => Promise.reject(new Error('offline')),
    );
    gate.intercept(leaving('/a'));
    gate.discard();
    await Promise.resolve();
    await Promise.resolve();
    const later = leaving('/b');
    gate.intercept(later);
    expect(later.cancel).toHaveBeenCalledOnce();
  });
});
