import { describe, expect, it } from 'vitest';
import { Gestures, type Gesture, type View } from './gestures.js';

// A picture 400 wide and 200 high; a point is from its top left corner.
const box = { width: 400, height: 200 };
const whole: View = { scale: 1, x: 0, y: 0 };

/** One finger from a place to another in ten steps. */
function swipe(
  g: Gestures,
  [x0, y0]: number[],
  [x1, y1]: number[],
  { ms = 200, at = 0, id = 1 } = {},
): Gesture {
  g.down(id, x0, y0, at);
  for (let i = 1; i <= 10; i++)
    g.drag(id, x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10, at + (ms * i) / 10);
  return g.up(id, at + ms);
}

function tap(g: Gestures, x: number, y: number, at: number): Gesture {
  g.down(1, x, y, at);
  return g.up(1, at + 40);
}

/** Zoomed in to 2.5 about a point. */
function zoomed(x = 200, y = 100): Gestures {
  const g = new Gestures(box);
  tap(g, x, y, 0);
  expect(tap(g, x, y, 150).view.scale).toBe(2.5);
  return g;
}

/** Where a point of the picture, from its top left corner, is drawn. */
const drawn = ({ scale, x, y }: View, px: number, py: number) => ({
  x: 200 + x + (px - 200) * scale,
  y: 100 + y + (py - 100) * scale,
});

describe('a swipe', () => {
  it('goes to the next file to the left, and to the previous to the right', () => {
    expect(swipe(new Gestures(box), [200, 100], [140, 100])).toEqual({ view: whole, move: 'next' });
    expect(swipe(new Gestures(box), [200, 100], [260, 110])).toEqual({
      view: whole,
      move: 'previous',
    });
  });

  it('moves nothing until it ends', () => {
    const g = new Gestures(box);
    g.down(1, 200, 100, 0);
    expect(g.drag(1, 100, 100, 100)).toEqual({ view: whole });
  });

  it('may be slow when it is long, and not when it is short', () => {
    expect(swipe(new Gestures(box), [300, 100], [100, 100], { ms: 1500 }).move).toBe('next');
    expect(swipe(new Gestures(box), [200, 100], [140, 100], { ms: 1500 }).move).toBeUndefined();
  });

  it('does nothing when it is short, mostly vertical or taken back', () => {
    expect(swipe(new Gestures(box), [200, 100], [170, 100])).toEqual({ view: whole });
    expect(swipe(new Gestures(box), [200, 20], [140, 120])).toEqual({ view: whole });
    const g = new Gestures(box);
    g.down(1, 200, 100, 0);
    g.drag(1, 100, 100, 100);
    g.drag(1, 195, 100, 200);
    expect(g.up(1, 210)).toEqual({ view: whole });
  });

  it('pans a picture that is zoomed', () => {
    const g = zoomed();
    const { view, move } = swipe(g, [200, 100], [140, 100], { at: 1000 });
    expect(move).toBeUndefined();
    expect(view).toEqual({ scale: 2.5, x: -60, y: 0 });
  });

  it('doesn’t count when the browser took it over', () => {
    const g = new Gestures(box);
    g.down(1, 200, 100, 0);
    g.drag(1, 100, 100, 100);
    g.cancel(1);
    expect(g.up(1, 120)).toEqual({ view: whole });
    expect(swipe(g, [200, 100], [140, 100], { at: 500 }).move).toBe('next');
  });
});

describe('two fingers', () => {
  it('zoom about their middle, which stays where it is', () => {
    const g = new Gestures(box);
    g.down(1, 90, 100, 0);
    g.down(2, 110, 100, 10);
    g.drag(1, 80, 100, 50);
    const { view } = g.drag(2, 120, 100, 50);
    expect(view.scale).toBeCloseTo(2);
    expect(drawn(view, 100, 100)).toEqual({ x: 100, y: 100 });
  });

  it('take the picture with them as they move', () => {
    const g = new Gestures(box);
    g.down(1, 150, 100, 0);
    g.down(2, 250, 100, 0);
    g.drag(1, 100, 110, 50);
    const { view } = g.drag(2, 300, 110, 50);
    expect(view.scale).toBeCloseTo(2);
    expect(view.y).toBeCloseTo(10);
  });

  it('zoom no further than 5, and no smaller than the whole', () => {
    const g = new Gestures(box);
    g.down(1, 195, 100, 0);
    g.down(2, 205, 100, 0);
    expect(g.drag(2, 405, 100, 50).view.scale).toBe(5);
    expect(g.drag(2, 196, 100, 90).view).toEqual(whole);
  });

  it('never swipe, whichever is lifted first', () => {
    const g = new Gestures(box);
    g.down(1, 100, 100, 0);
    g.down(2, 200, 100, 0);
    g.drag(1, 20, 100, 50);
    g.drag(2, 120, 100, 50);
    expect(g.up(1, 60).move).toBeUndefined();
    g.drag(2, 20, 100, 100);
    expect(g.up(2, 110)).toEqual({ view: whole });
  });

  it('leave the one that stays to pan from there', () => {
    const g = new Gestures(box);
    g.down(1, 150, 100, 0);
    g.down(2, 250, 100, 0);
    g.drag(1, 100, 100, 50);
    const was = g.drag(2, 300, 100, 50).view;
    expect(g.up(1, 60).view).toEqual(was);
    expect(g.drag(2, 310, 100, 80).view.x).toBeCloseTo(was.x + 10);
  });

  it('that end a hair above the whole leave it whole, so that a swipe moves on', () => {
    const g = new Gestures(box);
    g.down(1, 150, 100, 0);
    g.down(2, 250, 100, 0);
    expect(g.drag(2, 253, 100, 50).view.scale).toBeCloseTo(1.03);
    g.up(1, 60);
    expect(g.up(2, 70).view).toEqual(whole);
  });
});

it('a picture can’t be dragged out of its box', () => {
  const g = zoomed();
  // At 2.5 it is 1000 by 500, so it hangs over by 300 and 150 on each side.
  expect(swipe(g, [0, 0], [900, 900], { at: 1000 }).view).toEqual({ scale: 2.5, x: 300, y: 150 });
  expect(swipe(g, [900, 900], [0, 0], { at: 2000 }).view).toEqual({
    scale: 2.5,
    x: -300,
    y: -150,
  });
});

describe('two taps', () => {
  it('zoom to 2.5 at that point, and two more back to the whole', () => {
    const g = new Gestures(box);
    expect(tap(g, 120, 80, 0)).toEqual({ view: whole });
    const { view } = tap(g, 120, 80, 150);
    expect(view.scale).toBe(2.5);
    expect(drawn(view, 120, 80)).toEqual({ x: 120, y: 80 });
    expect(tap(g, 300, 20, 1000).view).toEqual(view);
    expect(tap(g, 300, 20, 1150)).toEqual({ view: whole });
  });

  it('are not two when they are too far apart, or too late', () => {
    for (const [x, at] of [
      [155, 150],
      [120, 400],
    ]) {
      const g = new Gestures(box);
      tap(g, 120, 80, 0);
      expect(tap(g, x, 80, at).view).toEqual(whole);
    }
    const near = new Gestures(box);
    tap(near, 120, 80, 0);
    expect(tap(near, 145, 80, 250).view.scale).toBe(2.5);
  });

  it('are not a tap and a swipe, or three taps twice over', () => {
    const g = new Gestures(box);
    tap(g, 120, 80, 0);
    expect(swipe(g, [120, 80], [60, 80], { at: 60, ms: 100 })).toEqual({
      view: whole,
      move: 'next',
    });
    const three = new Gestures(box);
    tap(three, 120, 80, 0);
    tap(three, 120, 80, 100);
    expect(tap(three, 120, 80, 200).view.scale).toBe(2.5);
  });
});

it('what can’t be zoomed stays whole, and swipes', () => {
  const g = new Gestures(box, { zooms: false });
  tap(g, 120, 80, 0);
  expect(tap(g, 120, 80, 150).view).toEqual(whole);
  g.down(1, 150, 100, 500);
  g.down(2, 250, 100, 500);
  expect(g.drag(2, 350, 100, 550).view).toEqual(whole);
  g.up(1, 560);
  g.up(2, 560);
  expect(swipe(g, [200, 100], [140, 100], { at: 1000 }).move).toBe('next');
});

it('in a box of another size the same part of the picture is in the middle', () => {
  const g = zoomed();
  swipe(g, [200, 100], [140, 120], { at: 1000 });
  expect(g.resize({ width: 800, height: 400 }).view).toEqual({ scale: 2.5, x: -120, y: 40 });
});

describe('a tall picture', () => {
  // As fitted in a stage 400 wide and 640 high.
  const long = { width: 40, height: 640 }; // 500 by 8000
  const tall = { width: 163.84, height: 640 }; // 1280 by 5000

  it.each([
    ['500 by 8000', long, 10, 25],
    ['1280 by 5000', tall, 400 / 163.84, (400 / 163.84) * 2.5],
  ])('%s fills the stage’s width after two taps, and zooms further', (_, box, fills, most) => {
    const g = new Gestures(box, { stage: 400 });
    tap(g, 30, 200, 0);
    const { view } = tap(g, 30, 200, 150);
    expect(view.scale).toBeCloseTo(fills);
    // In the middle, wherever across it was tapped, and with what was tapped at the same height.
    expect(view.x).toBe(0);
    expect(320 + view.y + (200 - 320) * view.scale).toBeCloseTo(200);
    expect(swipe(g, [20, 300], [120, 200], { at: 1000 }).view).toEqual({
      ...view,
      y: view.y - 100,
    });

    g.down(1, 10, 300, 2000);
    g.down(2, 20, 300, 2000);
    expect(g.drag(2, 2000, 300, 2050).view.scale).toBeCloseTo(Math.max(5, most));
    g.cancel(1);
    g.cancel(2);
    tap(g, 20, 300, 3000);
    expect(tap(g, 20, 300, 3150).view).toEqual(whole);
  });

  it('is in the middle while it is narrower than the stage, and no further than its edges after', () => {
    const g = new Gestures(long, { stage: 400 });
    g.down(1, 15, 320, 0);
    g.down(2, 25, 320, 0);
    expect(g.drag(2, 65, 320, 50).view).toMatchObject({ scale: 5, x: 0 });
    expect(g.drag(2, 215, 320, 100).view.scale).toBe(20);
    g.up(2, 110);
    // 800 wide in 400.
    expect(g.drag(1, 2000, 320, 150).view.x).toBe(200);
  });

  it('tapped at its end shows its end', () => {
    const g = new Gestures(long, { stage: 400 });
    tap(g, 20, 640, 0);
    expect(tap(g, 20, 640, 150).view).toEqual({ scale: 10, x: 0, y: -2880 });
  });

  it('is zoomed no further than it may be once the stage is another', () => {
    const g = new Gestures(long, { stage: 400 });
    g.down(1, 15, 320, 0);
    g.down(2, 25, 320, 0);
    g.drag(2, 2000, 320, 50);
    expect(g.resize({ width: 20, height: 320 }, 60).view.scale).toBe(7.5);
  });
});

it.each([
  ['a wide one', { width: 400, height: 50 }, 400],
  ['one of half the stage’s width', { width: 200, height: 300 }, 400],
  ['a small one that isn’t tall', { width: 48, height: 48 }, 400],
])('%s zooms as ever', (_, box, stage) => {
  const g = new Gestures(box, { stage });
  tap(g, 30, 20, 0);
  const { view } = tap(g, 30, 20, 150);
  expect(view.scale).toBe(2.5);
  expect(box.width / 2 + view.x + (30 - box.width / 2) * 2.5).toBeCloseTo(30);
  g.down(1, 10, 20, 1000);
  g.down(2, 20, 20, 1000);
  expect(g.drag(2, 2000, 20, 1050).view.scale).toBe(5);
});

it('a finger that is cancelled leaves a picture that is almost whole whole', () => {
  const g = new Gestures(box);
  g.down(1, 150, 100, 0);
  g.down(2, 250, 100, 0);
  expect(g.drag(2, 254, 100, 50).view.scale).toBeGreaterThan(1);
  g.cancel(1);
  expect(g.cancel(2).view).toEqual(whole);
});

it('a finger that is lost counts no more once it is cleared, and the tap before it does', () => {
  const g = new Gestures(box);
  g.down(7, 10, 10, 0);
  g.clear();
  expect(g.fingers).toBe(0);
  expect(swipe(g, [200, 100], [140, 100], { at: 1000 }).move).toBe('next');
  tap(g, 200, 100, 2000);
  g.clear();
  expect(tap(g, 200, 100, 2150).view.scale).toBe(2.5);
});

describe('by steps', () => {
  it('zooms about the middle of what is in view, as far as it goes', () => {
    const g = new Gestures(box);
    expect(g.step(1).view).toEqual({ scale: 1.5, x: 0, y: 0 });
    expect(swipe(g, [200, 100], [250, 100]).view).toEqual({ scale: 1.5, x: 50, y: 0 });
    expect(g.step(1).view).toEqual({ scale: 2.25, x: 75, y: 0 });
    for (let i = 0; i < 5; i++) g.step(1);
    expect(g.step(1).view.scale).toBe(5);
    for (let i = 0; i < 5; i++) g.step(-1);
    expect(g.step(-1).view).toEqual(whole);
  });

  it('is whole again at once, and what can’t be zoomed stays so', () => {
    const g = zoomed(50, 50);
    expect(g.fit().view).toEqual(whole);
    expect(new Gestures(box, { zooms: false }).step(1).view).toEqual(whole);
  });
});
