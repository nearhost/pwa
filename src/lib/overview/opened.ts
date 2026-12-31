// What the core opened for the person, on a networked core that opens nothing in a browser of its
// own: each tree's newest document, each collection of media and each passthrough with a network
// address, newest first, less what the person has dismissed.
import type { State } from '#lib/api/types.js';
import { requesterName } from '#lib/approvals/model.js';
import { readerHref, time, titleOf, whereOf } from '#lib/documents/model.js';
import { agentText, collectionHref, collections, filesCount, nameOf } from '#lib/files/model.js';

export type OpenedEntry = {
  /** The id of a tree, a collection or a passthrough: what dismissals and arrivals are kept by. */
  key: string;
  kind: 'document' | 'collection' | 'passthrough';
  /** The app's own path for a document or a collection; the network address for a passthrough. */
  href: string;
  /** A document's path in its tree; empty for the others. */
  path: string;
  title: string;
  /**
   * The title as it reads inside a sentence: an unlabelled passthrough is "port 6006", and a
   * titled collection has its count, "Homepage hero options, 6 files".
   */
  inSentence: string;
  /** That count, "6 files", apart from the title, which the agent wrote; a titled collection's. */
  count?: string;
  where: string;
  requester: string;
  opened: string;
};

/**
 * One entry per tree (its newest document), per collection and per passthrough that has a network
 * address, newest first, leaving out one opened no later than its dismissal mark.
 * Collections come first of those opened at the same time, as in the Files list.
 */
export function openedEntries(
  state: State | undefined,
  machine: string,
  dismissed: (key: string) => string | undefined,
): OpenedEntry[] {
  const out: OpenedEntry[] = [];
  for (const c of collections(state)) {
    const mark = dismissed(c.ID);
    if (mark !== undefined && time(c.Opened) <= time(mark)) continue;
    const title = nameOf(c);
    // An untitled one is "hero-linen.jpg and 5 more", which says how many already.
    const count = c.Title ? filesCount(c.Files.length) : undefined;
    out.push({
      key: c.ID,
      kind: 'collection',
      href: collectionHref(c.ID),
      path: '',
      title,
      inSentence: count ? `${title}, ${count}` : title,
      count,
      where: whereOf(c.Server, machine),
      requester: agentText(requesterName(c.Requester)),
      opened: c.Opened,
    });
  }
  for (const tree of state?.documents ?? []) {
    const newest = tree.Docs?.[0];
    if (!newest) continue;
    const mark = dismissed(tree.ID);
    if (mark !== undefined && time(newest.Opened) <= time(mark)) continue;
    const title = agentText(titleOf(newest.Path));
    out.push({
      key: tree.ID,
      kind: 'document',
      href: readerHref(tree.ID, newest.Path),
      path: newest.Path,
      title,
      inSentence: title,
      where: whereOf(tree.Server, machine),
      requester: agentText(requesterName(tree.Requester)),
      opened: newest.Opened,
    });
  }
  for (const pass of state?.passthroughs ?? []) {
    if (!pass.NetworkURL) continue;
    const mark = dismissed(pass.ID);
    if (mark !== undefined && time(pass.Opened) <= time(mark)) continue;
    const label = agentText(pass.Label);
    out.push({
      key: pass.ID,
      kind: 'passthrough',
      href: pass.NetworkURL,
      path: '',
      title: label || `Port ${pass.Remote}`,
      inSentence: label || `port ${pass.Remote}`,
      where: whereOf(pass.Server, machine),
      requester: agentText(requesterName(pass.Requester)),
      opened: pass.Opened,
    });
  }
  return out.sort((a, b) => time(b.opened) - time(a.opened));
}
