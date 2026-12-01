// Tells what has newly been opened since the app last looked: the banner's source.
import type { OpenedEntry } from './opened.js';

const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

export class Arrivals {
  // The newest time opened seen for each tree. Plain bookkeeping, nothing renders it.
  private seen = new Map<string, number>();
  private started = false;

  /**
   * Takes the entries as they stand now. The first call only records them. A later one returns the
   * newest entry opened after what was seen for its tree (or in a tree not seen before), if any.
   */
  see(entries: OpenedEntry[]): OpenedEntry | undefined {
    let arrival: OpenedEntry | undefined;
    for (const entry of entries) {
      const at = time(entry.opened);
      const before = this.seen.get(entry.treeId);
      if (this.started && (before === undefined || at > before)) {
        if (!arrival || at > time(arrival.opened)) arrival = entry;
      }
      if (before === undefined || at > before) this.seen.set(entry.treeId, at);
    }
    this.started = true;
    return arrival;
  }
}
