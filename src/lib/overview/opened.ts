// What the core opened for the person, on a networked core that opens nothing in a browser of its
// own: each tree's newest document and each passthrough with a network address, newest first, less
// what the person has dismissed.
import type { State } from '#lib/api/types.js';
import { requesterName } from '#lib/approvals/model.js';
import { readerHref, titleOf, whereOf } from '#lib/documents/model.js';

export type OpenedEntry = {
  /** A tree's id, or a passthrough's id: what dismissals and arrivals are kept by. */
  key: string;
  kind: 'document' | 'passthrough';
  /** The reader's path for a document; the network address for a passthrough. */
  href: string;
  /** A document's path in its tree; empty for a passthrough. */
  path: string;
  title: string;
  /** The title as it reads inside a sentence: an unlabelled passthrough is "port 6006". */
  inSentence: string;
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
 * One entry per tree (its newest document) and per passthrough that has a network address, newest
 * first, leaving out one opened no later than its dismissal mark.
 */
export function openedEntries(
  state: State | undefined,
  machine: string,
  dismissed: (key: string) => string | undefined,
): OpenedEntry[] {
  const out: OpenedEntry[] = [];
  for (const tree of state?.documents ?? []) {
    const newest = tree.Docs?.[0];
    if (!newest) continue;
    const mark = dismissed(tree.ID);
    if (mark !== undefined && time(newest.Opened) <= time(mark)) continue;
    out.push({
      key: tree.ID,
      kind: 'document',
      href: readerHref(tree.ID, newest.Path),
      path: newest.Path,
      title: titleOf(newest.Path),
      inSentence: titleOf(newest.Path),
      where: whereOf(tree.Server, machine),
      requester: requesterName(tree.Requester),
      opened: newest.Opened,
    });
  }
  for (const pass of state?.passthroughs ?? []) {
    if (!pass.NetworkURL) continue;
    const mark = dismissed(pass.ID);
    if (mark !== undefined && time(pass.Opened) <= time(mark)) continue;
    out.push({
      key: pass.ID,
      kind: 'passthrough',
      href: pass.NetworkURL,
      path: '',
      title: pass.Label || `Port ${pass.Remote}`,
      inSentence: pass.Label || `port ${pass.Remote}`,
      where: whereOf(pass.Server, machine),
      requester: requesterName(pass.Requester),
      opened: pass.Opened,
    });
  }
  return out.sort((a, b) => time(b.opened) - time(a.opened));
}
