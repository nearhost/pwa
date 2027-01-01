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

/** The width over the height of a file's small picture in the viewer's strip, before its limits. */
export function thumbRatio(
  kind: 'image' | 'video' | 'audio',
  size: { width: number; height: number } | undefined,
): number {
  return kind === 'audio' ? 1 : size ? tileRatio(size.width, size.height) : usualRatio;
}

/**
 * The box of a picture or video in the room there is for it, all of it there: one that doesn't grow
 * is never larger than it is itself. While its size isn't known it is taken to be 16:9.
 */
export function fitted(
  size: { width: number; height: number } | undefined,
  room: { width: number; height: number },
  grows: boolean,
): { width: number; height: number } {
  const known = size && size.width > 0 && size.height > 0 ? size : undefined;
  const { width, height } = known ?? { width: 16, height: 9 };
  const most = grows || !known ? Infinity : 1;
  const scale = Math.max(0, Math.min(room.width / width, room.height / height, most));
  return { width: width * scale, height: height * scale };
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

/** How many loads count at once, and how many there may be with those that have stalled. */
export const mostLoads = 4;
export const mostRequests = 8;

/**
 * How long a load may show no progress, in ms, before it no longer counts and another may start
 * beside it. It goes on: a browser tells of no progress for an image, however well it comes.
 */
export const stallAfter = 20_000;

/** How long nothing may come of any load, in ms, before one gives up its request for others. */
export const quietFor = 60_000;

/** How long a file may load, in ms, before it may have to give up, by how often it has. */
export function allowance(gaveUp: number): number {
  return 60_000 * 2 ** gaveUp;
}

export interface Running {
  src: string;
  /** When it started, and when it last showed progress. */
  started: number;
  moved: number;
  /** Its allowance. */
  allowed: number;
  /** Not to be stopped: a sound someone started, or a question about a file that failed. */
  fixed?: boolean;
}

export interface Queue {
  running: Running[];
  /** The files that wait, the first to go first. */
  waiting: string[];
  /** When a load last finished or showed progress, or the page was last shown. */
  quietSince: number;
  visible: boolean;
  /** How many files play that aren't in running. */
  sounds?: number;
}

const stalled = (r: Running, now: number) => now - r.moved >= stallAfter;
const mayRun = (r: Running, waiting: string[]) => r.allowed * (waiting.length === 0 ? 2 : 1);

/**
 * What to do so that the files waiting load as they may. A large picture over a slow link looks
 * the same as one that never answers, so a load gives up its request only when mostRequests run,
 * nothing has come of any for quietFor, and it has had its own allowance: a stalled one first, then
 * the one that has run longest. When no file waits, one may still have died without a word, so after
 * twice its allowance it gives up too, and starts afresh itself. While the page is hidden nothing
 * starts and none gives up. For a sound that plays, the last load started stops.
 */
export function nextLoads(
  { running, waiting, quietSince, visible, sounds = 0 }: Queue,
  now: number,
): { start: string[]; stop: string[]; giveUp: string[] } {
  const active = running.filter((r) => !stalled(r, now));
  let free = mostLoads - sounds - active.length;
  const over = sounds > 0 && free < 0 ? free : 0;
  const byAge = (a: Running, b: Running) => a.started - b.started;
  const movable = active.filter((r) => !r.fixed).sort(byAge);
  const stop = over < 0 ? movable.slice(over).map((r) => r.src) : [];
  const start: string[] = [];
  const giveUp: string[] = [];
  if (!visible) return { start, stop, giveUp };

  const spent =
    now - quietSince < quietFor
      ? []
      : running
          .filter((r) => !r.fixed && now - r.started >= mayRun(r, waiting))
          .sort((a, b) => Number(stalled(b, now)) - Number(stalled(a, now)) || byAge(a, b));
  if (waiting.length === 0) {
    const again = spent.slice(0, Math.max(0, free)).map((r) => r.src);
    return { start: again, stop, giveUp: again };
  }
  for (const src of waiting) {
    if (free <= 0) break;
    if (running.length - giveUp.length + start.length + sounds >= mostRequests) {
      const out = spent.shift();
      if (!out) break;
      giveUp.push(out.src);
      if (!stalled(out, now)) free++;
    }
    start.push(src);
    free--;
  }
  return { start, stop, giveUp };
}

/** When nextLoads may next answer otherwise by itself, if it may. */
export function nextLook(
  { running, waiting, quietSince, visible, sounds = 0 }: Queue,
  now: number,
): number | undefined {
  if (!visible) return undefined;
  const times = running.map((r) => r.moved + stallAfter);
  if (waiting.length === 0 || running.length + sounds >= mostRequests) {
    for (const r of running)
      if (!r.fixed) times.push(Math.max(r.started + mayRun(r, waiting), quietSince + quietFor));
  }
  const next = Math.min(...times.filter((t) => t > now));
  return Number.isFinite(next) ? next : undefined;
}

/**
 * The furthest a sound of a length is set to, in s: just before its end, from where it plays out by
 * itself. Chromium fails to go to the very end of some.
 */
export function lastPlace(length: number): number {
  return Math.max(0, length - 0.1);
}

/** A length of time as a player shows it, "0:24" or "1:02:03"; empty when it isn't known. */
export function clock(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '';
  const whole = Math.round(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
