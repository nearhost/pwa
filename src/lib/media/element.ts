// What a page's images, video and audio have in common as elements.

/**
 * Ends what an element is doing as it leaves the page: it would otherwise go on loading, and
 * holding one of the few streams the core allows, until the browser cleans it away.
 * WebKit goes on with an image's request all the same: nothing a page can do ends that.
 */
export function letGo(node: HTMLImageElement | HTMLMediaElement) {
  return () => {
    if (node instanceof HTMLMediaElement) node.pause();
    node.removeAttribute('src');
    if (node instanceof HTMLMediaElement) node.load();
  };
}

/**
 * Whether what is known of a sound or video is here, and it is still on the page: an element that
 * has left may yet tell of what happened before. One that stops loading (suspend) may have nothing.
 */
export function hasDetails(node: HTMLMediaElement): boolean {
  return node.isConnected && node.readyState >= node.HAVE_METADATA;
}

let heard: HTMLMediaElement | undefined;

/** Whether nothing plays. */
export function isQuiet(): boolean {
  return !heard || heard.paused;
}

/** Says that node plays now, so that whatever else played stops: one file is heard at a time. */
export function hear(node: HTMLMediaElement) {
  if (heard !== node) heard?.pause();
  heard = node;
}
