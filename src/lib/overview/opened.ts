// What the core opened for the person, on a networked core that opens nothing in a browser of its
// own: each tree's newest document, newest first, less what the person has dismissed.
import type { State } from '#lib/api/types.js';
import { requesterName } from '#lib/approvals/model.js';
import { titleOf, whereOf } from '#lib/documents/model.js';

export type OpenedEntry = {
  treeId: string;
  path: string;
  title: string;
  where: string;
  requester: string;
  opened: string;
};

/** Go may write differing fractional-second lengths, so times are compared as times. */
export const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/**
 * One entry per tree (its newest document), newest first, leaving out a tree whose newest document
 * was opened no later than its dismissal mark.
 */
export function openedEntries(
  state: State | undefined,
  machine: string,
  dismissed: (treeId: string) => string | undefined,
): OpenedEntry[] {
  const out: OpenedEntry[] = [];
  for (const tree of state?.documents ?? []) {
    const newest = tree.Docs?.[0];
    if (!newest) continue;
    const mark = dismissed(tree.ID);
    if (mark !== undefined && time(newest.Opened) <= time(mark)) continue;
    out.push({
      treeId: tree.ID,
      path: newest.Path,
      title: titleOf(newest.Path),
      where: whereOf(tree.Server, machine),
      requester: requesterName(tree.Requester),
      opened: newest.Opened,
    });
  }
  return out.sort((a, b) => time(b.opened) - time(a.opened));
}
