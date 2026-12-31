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
 * settleAfter.
 */
export function settledCount(tiles: { ratio?: number; failed: boolean; waited: number }[]): number {
  const holds = tiles.findIndex(
    (t) => t.ratio === undefined && !t.failed && t.waited < settleAfter,
  );
  return holds < 0 ? tiles.length : holds;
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

/**
 * What loads next: what is loading and still wanted, then the most urgent of wanted (most urgent
 * first), up to most of them.
 */
export function nextLoads(loading: string[], wanted: string[], most: number): string[] {
  const kept = loading.filter((src) => wanted.includes(src)).slice(0, most);
  const more = wanted.filter((src) => !kept.includes(src));
  return [...kept, ...more.slice(0, most - kept.length)];
}

/** A length of time as a player shows it, "0:24" or "1:02:03"; empty when it isn't known. */
export function clock(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '';
  const whole = Math.round(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
