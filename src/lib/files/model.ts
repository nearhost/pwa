// The Files section: what agents have had Nearhost serve, documents by the folder they are in and
// media by the collection an agent showed together, with the addresses of both.
import type { State } from '#lib/api/types.js';
import { documentTrees, time, type TreeView } from '#lib/documents/model.js';

export type Collection = NonNullable<State['media']>[number];
export type MediaFile = Collection['Files'][number];

/** The collections served, newest first as the core lists them; none from a core before media. */
export function collections(state: State | undefined): Collection[] {
  return state?.media ?? [];
}

/** The collection with id, while the core still serves it. */
export function findCollection(state: State | undefined, id: string): Collection | undefined {
  return collections(state).find((c) => c.ID === id);
}

/**
 * What files with these names are called together, as the core's MediaName says it: the title, or
 * the first name with "and N more". An agent's words: show them through agentText.
 */
export function collectionName(title: string, names: string[]): string {
  if (title || names.length === 0) return title;
  return names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} more`;
}

/** A collection's name, safe to show. */
export function nameOf(c: Collection): string {
  return agentText(
    collectionName(
      c.Title,
      c.Files.map((f) => f.Name),
    ),
  );
}

/** The app's path to a collection, or to its file n, counting from 1. */
export function collectionHref(id: string, n?: number): string {
  const page = `/files/m/${encodeURIComponent(id)}`;
  return n === undefined ? page : `${page}/${n}`;
}

/**
 * Where the core serves file n of c, counting from 1. A file may have been written again under its
 * name when a set is shown again, so v is when that was: the address changes, and nothing the
 * browser has of the old file is used.
 */
export function mediaSrc(c: Collection, n: number): string {
  const name = encodeURIComponent(c.Files[n - 1].Name);
  return `/d/${encodeURIComponent(c.ID)}/${n}/${name}?v=${encodeURIComponent(c.Opened)}`;
}

// An emoji or a keycap's digit with its selector (the group, kept as it is), or one character that doesn't show.
const hidden =
  /(\p{Extended_Pictographic}\ufe0f|[0-9#*]\ufe0f(?=\u20e3))|\u034f|[\u17b4\u17b5]|[\u115f\u1160\u2800\u3164\uffa0]|[\u180b-\u180d\u180f\ufe00-\ufe0f\u{e0100}-\u{e01ef}]|[^\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}]/gu;

/**
 * An agent's text made safe to read on one line, as the core's safetext.Visible makes it: each
 * character that doesn't show, such as a zero-width space, a line break or a right-to-left
 * override, is its code point, <U+200B>, and a run of spaces is one. So is one that draws as blank
 * though it counts as a letter, a mark or a symbol, and a variation selector, unless it makes the
 * character before it an emoji: the core's is to get the same rule for these. Show it inside <bdi>.
 */
export function agentText(s: string): string {
  return s
    .replace(
      hidden,
      (c, emoji?: string) =>
        emoji ?? `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`,
    )
    .replace(/\p{Zs}+/gu, ' ')
    .trim();
}

/** "1 file", "6 files". */
export function filesCount(n: number): string {
  return n === 1 ? '1 file' : `${n} files`;
}

export type FilesEntry =
  | { kind: 'collection'; opened: string; collection: Collection }
  | { kind: 'tree'; opened: string; tree: TreeView };

/** What the Files list shows, newest first: a folder is as new as its newest document. */
export function filesList(state: State | undefined, machine: string): FilesEntry[] {
  const entries: FilesEntry[] = [
    ...collections(state).map(
      (collection) => ({ kind: 'collection', opened: collection.Opened, collection }) as const,
    ),
    ...documentTrees(state, machine).map(
      (tree) => ({ kind: 'tree', opened: tree.docs[0].opened, tree }) as const,
    ),
  ];
  return entries.sort((a, b) => time(b.opened) - time(a.opened));
}

/**
 * Where an address under /documents leads now: rest is what follows /documents/ (decoded), search
 * the query with its ?, if any. A decoded %2F makes segments of its own, so a path with a dot
 * segment, which the browser would resolve to another page, or an empty one, which the core refuses,
 * leads to the list.
 */
export function redirectTarget(rest: string, search: string): string {
  const segments = rest.split('/');
  const document = segments.every((s) => s !== '' && s !== '.' && s !== '..');
  const path = document ? `/d/${segments.map(encodeURIComponent).join('/')}` : '';
  return `/files${path}${search}`;
}
