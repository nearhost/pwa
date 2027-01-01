// What a collection's page and its viewer leave each other, so that the page is as it was when the
// reader comes back to it. Kept while the app is open, for the one collection last looked at.

export interface Size {
  width: number;
  height: number;
}

/** What a reader looks at on the page: the tiles in view, first to last, and where each is. */
export interface Looking {
  atTop: boolean;
  tiles: { key: string; top: number; height: number }[];
}

export interface Kept {
  id: string;
  /** All by a file's key: the ratio of its tile, and the size of its picture as far as known. */
  places: Map<string, number>;
  sizes: Map<string, Size>;
  looking?: Looking;
  /** The file the viewer showed last, while the reader comes back from it. */
  last?: string;
}

let kept: Kept | undefined;

export function keptOf(id: string): Kept {
  if (kept?.id !== id) kept = { id, places: new Map(), sizes: new Map() };
  return kept;
}
