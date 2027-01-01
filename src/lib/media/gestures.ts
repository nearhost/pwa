// What fingers on a picture mean: a swipe to another file, or a zoom and where it is moved to. It
// knows nothing of the page; points are in px from the top left corner of the picture's own box,
// the one it has unzoomed, and times are in ms.

/** How a picture is drawn: this much larger about its middle, then moved by x and y px. */
export type View = { scale: number; x: number; y: number };
export type Gesture = { view: View; move?: 'previous' | 'next' };

// A swipe is at least this far, and this fast (px a ms) unless it is a third of the picture.
const swipeLength = 50;
const swipeSpeed = 0.15;
// Two taps are one double tap within this time and this far apart.
const tapsWithin = 300;
const tapsApart = 30;
const tapZoom = 2.5;
const mostZoom = 5;
const keyZoom = 1.5;
// A finger that moves less than this is a tap. So close to unzoomed, a picture is unzoomed.
const still = 10;
const almostWhole = 1.05;

interface Point {
  x: number;
  y: number;
}

const between = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export class Gestures {
  #box: { width: number; height: number };
  #stage: number;
  #zooms: boolean;
  #view: View = { scale: 1, x: 0, y: 0 };
  #fingers = new Map<number, Point>();
  // The view and the fingers' places that the picture now moves from.
  #from: { view: View; points: Point[] } = { view: this.#view, points: [] };
  // The finger that is alone so far, which may be a swipe or a tap.
  #alone: { start: Point; at: number; moved: boolean } | undefined;
  #tap: (Point & { at: number }) | undefined;

  /**
   * The box is the picture's as it fits, and stage the width there is for it once it is zoomed. What
   * doesn't zoom, such as a video, is swiped all the same.
   */
  constructor(
    box: { width: number; height: number },
    { stage = box.width, zooms = true }: { stage?: number; zooms?: boolean } = {},
  ) {
    this.#box = box;
    this.#stage = stage;
    this.#zooms = zooms;
  }

  // A tall picture that fits at less than half the stage's width is read across all of it.
  get #tall(): boolean {
    const { width, height } = this.#box;
    return width > 0 && height > width && width < this.#stage / 2;
  }

  // The scale two taps zoom to, and the largest.
  get #tapped(): number {
    return this.#tall ? this.#stage / this.#box.width : tapZoom;
  }
  get #most(): number {
    return this.#zooms ? Math.max(mostZoom, 2.5 * (this.#tall ? this.#tapped : 0)) : 1;
  }

  /** How many are down. */
  get fingers(): number {
    return this.#fingers.size;
  }

  down(id: number, x: number, y: number, at: number): void {
    this.#alone = this.#fingers.size === 0 ? { start: { x, y }, at, moved: false } : undefined;
    this.#fingers.set(id, { x, y });
    this.#anchor();
  }

  drag(id: number, x: number, y: number, at: number): Gesture {
    void at;
    if (!this.#fingers.has(id)) return this.#now();
    this.#fingers.set(id, { x, y });
    if (this.#alone && distance(this.#alone.start, { x, y }) >= still) this.#alone.moved = true;

    const { view, points } = this.#from;
    const [a, b] = this.#points();
    if (!b) {
      if (view.scale > 1)
        this.#show(view.scale, view.x + a.x - points[0].x, view.y + a.y - points[0].y);
      return this.#now();
    }
    const scale = between(
      (view.scale * distance(a, b)) / Math.max(1, distance(points[0], points[1])),
      1,
      this.#most,
    );
    this.#zoom(view, scale, middle(points[0], points[1]), middle(a, b));
    return this.#now();
  }

  up(id: number, at: number): Gesture {
    const point = this.#fingers.get(id);
    if (!point) return this.#now();
    this.#fingers.delete(id);
    this.#anchor();
    const alone = this.#alone;
    this.#alone = undefined;
    this.#rest();
    if (!alone) return this.#now();

    const tap = this.#tap;
    this.#tap = undefined;
    if (!alone.moved) {
      if (at - alone.at > tapsWithin) return this.#now();
      if (tap && at - tap.at <= tapsWithin && distance(tap, point) <= tapsApart) {
        if (this.#view.scale > 1) this.#show(1, 0, 0);
        else this.#zoom(this.#view, Math.min(this.#tapped, this.#most), point, point);
      } else this.#tap = { ...point, at };
      return this.#now();
    }
    if (this.#view.scale > 1) return this.#now();
    const [dx, dy] = [point.x - alone.start.x, point.y - alone.start.y];
    const fast = Math.abs(dx) >= swipeSpeed * (at - alone.at);
    if (
      Math.abs(dx) < swipeLength ||
      Math.abs(dx) < 1.5 * Math.abs(dy) ||
      !(fast || Math.abs(dx) >= this.#box.width / 3)
    )
      return this.#now();
    return { ...this.#now(), move: dx < 0 ? 'next' : 'previous' };
  }

  /** The browser took the finger for something of its own: what it did counts for nothing more. */
  cancel(id: number): Gesture {
    this.#fingers.delete(id);
    this.#alone = this.#tap = undefined;
    this.#rest();
    this.#anchor();
    return this.#now();
  }

  /** None is down, whatever became of them. A tap before this may still be the first of two. */
  clear(): void {
    this.#fingers.clear();
    this.#alone = undefined;
    this.#rest();
  }

  /** A step larger or smaller, as by a key: what is in the middle stays there. */
  step(way: 1 | -1): Gesture {
    const centre = { x: this.#box.width / 2, y: this.#box.height / 2 };
    const scale = between(this.#view.scale * keyZoom ** way, 1, this.#most);
    if (scale < almostWhole) return this.fit();
    this.#zoom(this.#view, scale, centre, centre);
    this.#anchor();
    return this.#now();
  }

  /** All of it in view again. */
  fit(): Gesture {
    this.#show(1, 0, 0);
    this.#anchor();
    return this.#now();
  }

  /** The box, and the stage, have another size: what is in the middle stays there. */
  resize(box: { width: number; height: number }, stage = box.width): Gesture {
    const { scale, x, y } = this.#view;
    const was = this.#box;
    this.#box = box;
    this.#stage = stage;
    this.#show(
      Math.min(scale, this.#most),
      (x * box.width) / (was.width || 1),
      (y * box.height) / (was.height || 1),
    );
    this.#anchor();
    return this.#now();
  }

  #rest() {
    if (this.#fingers.size === 0 && this.#view.scale < almostWhole) this.#show(1, 0, 0);
  }

  #now(): Gesture {
    return { view: this.#view };
  }

  #points(): Point[] {
    return [...this.#fingers.values()];
  }

  // What comes now moves the picture from where it is.
  #anchor() {
    this.#from = { view: this.#view, points: this.#points() };
  }

  // Draws it at a scale so that what was at one place, in a view, is at another.
  #zoom(was: View, scale: number, from: Point, to: Point) {
    const grown = scale / was.scale;
    const { width, height } = this.#box;
    this.#show(
      scale,
      to.x - width / 2 - (from.x - width / 2 - was.x) * grown,
      to.y - height / 2 - (from.y - height / 2 - was.y) * grown,
    );
  }

  // As far as it goes: its edges never come inside its box, nor a tall one's sides inside the stage.
  #show(scale: number, x: number, y: number) {
    const { width, height } = this.#box;
    const over = (size: number, within = size) => Math.max(0, scale * size - within) / 2;
    const [w, h] = [over(width, this.#tall ? this.#stage : width), over(height)];
    // Without a -0, which is another number to some.
    this.#view = { scale, x: between(x, -w, w) || 0, y: between(y, -h, h) || 0 };
  }
}

const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
