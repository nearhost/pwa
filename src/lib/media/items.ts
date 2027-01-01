// A collection's files as its page and the viewer show them.
import {
  agentText,
  collectionHref,
  mediaSrc,
  type Collection,
  type MediaFile,
} from '#lib/files/model.js';

export interface Item {
  /** The file by its path, the same when the set is shown again, in another order or not. */
  key: string;
  /** Counting from 1. */
  n: number;
  kind: MediaFile['Kind'];
  /** The agent's words, safe to show; the caption may be empty. */
  caption: string;
  name: string;
  /** What the file is called: its caption, or its name without one. */
  called: string;
  /** Another address each time the set is shown, so all that is known by it starts afresh. */
  src: string;
  /** The viewer's page for it. */
  href: string;
}

export function itemsOf(collection: Collection): Item[] {
  // The core lists a path once; were it twice, each would still be a file of its own.
  const times = new Map<string, number>();
  return collection.Files.map((file, i) => {
    const time = (times.get(file.Path) ?? 0) + 1;
    times.set(file.Path, time);
    const [caption, name] = [agentText(file.Caption), agentText(file.Name)];
    return {
      key: `${time}:${file.Path}`,
      n: i + 1,
      kind: file.Kind,
      caption,
      name,
      called: caption || name,
      src: mediaSrc(collection, i + 1),
      href: collectionHref(collection.ID, i + 1),
    };
  });
}

/** The file an address names by its number from 1, if the set has it. */
export function itemAt(items: Item[], n: string): Item | undefined {
  return /^[1-9]\d*$/.test(n) ? items[Number(n) - 1] : undefined;
}

/** Whether a click on a link is one to follow it here, and not in another tab, say. */
export function isPlain(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
