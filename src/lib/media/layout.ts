// Where a collection's files go on its page, and which of them load. A tile's box is decided once,
// before it is shown, so nothing that a later file does moves it.

/** How long a file may keep those after it from being shown, in ms, while its size isn't known. */
export const settleAfter = 1500;

/** What a tile is taken to be until its file says otherwise, and what an audio tile is. */
export const usualRatio = 16 / 9;

/** The space between two tiles of a row, in px. */
export const gap = 16;

// From this width there are rows; below it, one column. Two tiles in less would be small.
const rowsFrom = 640;
// About how wide a 16:9 tile is in a row, with the space after it.
const place = 388;

/**
 * A tile's width over its height: the file's, but a panorama is no flatter than 3:1 and a long
 * screenshot no taller than 1:2, so neither shrinks to a sliver nor fills the page.
 */
export function tileRatio(width: number, height: number): number {
  if (!(width > 0 && height > 0)) return usualRatio;
  return Math.min(3, Math.max(0.5, width / height));
}

/**
 * How many tiles from the start may be shown: every one of them has a ratio, failed, or waited
 * settleAfter. Never fewer than up to the last that has its place already, whatever is before it.
 */
export function settledCount(
  tiles: { ratio?: number; failed: boolean; waited: number; placed?: boolean }[],
): number {
  const holds = tiles.findIndex(
    (t) => t.ratio === undefined && !t.failed && t.waited < settleAfter,
  );
  return Math.max(holds < 0 ? tiles.length : holds, tiles.findLastIndex((t) => t.placed) + 1);
}

/**
 * Where to put the top of the tile a reader looks at, from where it was over the top of the view
 * (negative) or below it, when its height goes from was to is: as much of it is above as before.
 */
export function keptTop(top: number, was: number, is: number): number {
  return top < 0 && was > 0 ? (top / was) * is : top;
}

/**
 * How the tiles go in width: how many 16:9 ones there are across, and their height. One across is
 * a column, where each tile has the whole width and its own height.
 */
export function gridOf(width: number): { across: number; height: number } {
  const count = width < rowsFrom ? 1 : Math.max(2, Math.round((width + gap) / place));
  return { across: count, height: (width - (count - 1) * gap) / count / usualRatio };
}

/**
 * How many more files to load for the room there is after the tiles shown, whose sizes aren't known
 * yet: enough rows of the pitch to fill it, and four files at most.
 */
export function ahead(room: number, pitch: number, inRow: number): number {
  return room <= 0 ? 0 : Math.min(4, Math.ceil(room / pitch) * inRow);
}

/** How many files load at once, and how many when some of them have stalled. */
export const mostLoads = 4;
export const mostRequests = 8;

/** How long a load may show no progress, in ms, before another may start beside it. */
export const stallAfter = 10_000;

export interface Running {
  src: string;
  /** When it started, and when it last showed progress. */
  started: number;
  moved: number;
  /** Not to be stopped: a sound someone started, or a question about a file that failed. */
  fixed?: boolean;
}

export interface Waiting {
  src: string;
  /** When it gave up its request for others, if it did. */
  gaveUp?: number;
}

/**
 * What to do so that the files waiting, the first to go first, load as they may. A load that has
 * stalled goes on, as a large picture over a slow link has to, but another starts beside it. With
 * mostRequests running, the one that has run longest gives up its request, to wait behind the rest.
 * That is not for one that has just given up its own: it waits as long as a load takes to stall.
 * sounds is how many files play that aren't in running; for one, the last load started stops.
 */
export function nextLoads(
  running: Running[],
  waiting: Waiting[],
  now: number,
  sounds = 0,
): { start: string[]; stop: string[]; giveUp: string[] } {
  const stalled = (r: Running) => now - r.moved >= stallAfter;
  const byAge = [...running].sort((a, b) => a.started - b.started);
  const movable = byAge.filter((r) => !r.fixed);
  const active = byAge.filter((r) => !stalled(r));
  let free = mostLoads - sounds - active.length;
  const over = sounds > 0 && free < 0 ? free : 0;
  const stop = over < 0 ? movable.filter((r) => !stalled(r)).slice(over) : [];
  const start: string[] = [];
  const giveUp: string[] = [];
  for (const { src, gaveUp } of waiting) {
    if (free <= 0) break;
    if (running.length - giveUp.length + start.length + sounds >= mostRequests) {
      if (gaveUp !== undefined && now - gaveUp < stallAfter) continue;
      const longest = movable.shift();
      if (!longest) break;
      giveUp.push(longest.src);
      if (!stalled(longest)) free++;
    }
    start.push(src);
    free--;
  }
  return { start, stop: stop.map((r) => r.src), giveUp };
}

/** When nextLoads may next answer otherwise by itself, if it may. */
export function nextLook(running: Running[], waiting: Waiting[], now: number): number | undefined {
  if (waiting.length === 0) return undefined;
  const times = [...running.map((r) => r.moved), ...waiting.map((w) => w.gaveUp ?? -Infinity)];
  const next = Math.min(...times.map((t) => t + stallAfter).filter((t) => t > now));
  return Number.isFinite(next) ? next : undefined;
}

/** A length of time as a player shows it, "0:24" or "1:02:03"; empty when it isn't known. */
export function clock(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '';
  const whole = Math.round(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
