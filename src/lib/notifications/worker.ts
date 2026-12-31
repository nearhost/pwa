// What the service worker does with a push and with a tap on its notification. Apart from the
// worker's own file so that it can be tested; it touches no DOM.
import { isAppPath, linkHost } from './links.js';
import { parsePush, shown } from './payload.js';
import { flags, keep, type Flags } from './stored.js';

const list = '/notifications';
// The notification is showing by then: this only holds the worker alive for the write.
const keepTimeout = 5000;
// A tap may open a window only for a short while after it: in Firefox, a second.
const flagsTimeout = 500;

/** What promise gives, or fallback if it fails or takes longer than ms. */
async function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Where a tap on the notification leads. With `&go` the page goes on to the external link of the
 * record with that ID: a page never takes a link from its own address.
 */
export function tapTarget(
  { id, link, cut }: { id: string; link?: string; cut?: boolean },
  opens: Flags['opens'],
): string {
  const page = `${list}?open=${encodeURIComponent(id)}`;
  if (link && isAppPath(link)) return link;
  if (link && linkHost(link) !== undefined) return opens === 'direct' ? link : `${page}&go`;
  // The core leaves a link too long for a push out of it; its record may still have one.
  return cut ? `${page}&go` : page;
}

/**
 * Shows the push and keeps it. It is always shown, whatever becomes of keeping it: iOS takes the
 * permission from an app that shows nothing for a push.
 */
export async function onPush(
  text: string | undefined,
  registration: Pick<ServiceWorkerRegistration, 'showNotification'>,
): Promise<void> {
  const n = parsePush(text);
  const showing = (async () => {
    const { title, options } = shown(n);
    try {
      await registration.showNotification(title, options);
    } catch {
      // Options a browser dislikes: the title alone.
      await registration.showNotification(title);
    }
  })();
  const keeping = within(keep(n), keepTimeout, undefined);
  // Both are waited for, however the other ends; then a failure to show is told.
  await Promise.allSettled([showing, keeping]);
  await showing;
}

export async function onTap(
  notification: Pick<Notification, 'data' | 'close'>,
  open: (url: string) => Promise<unknown>,
): Promise<void> {
  notification.close();
  // An older worker's notification may carry other data, or none.
  const { id, link, cut } = (notification.data ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !id) {
    await open(list);
    return;
  }
  const n = { id, link: typeof link === 'string' ? link : undefined, cut: cut === true };
  // Only an external link is opened differently by them, so nothing else waits for them. 'safari'
  // is what works on every device.
  let opens: Flags['opens'] = 'safari';
  if (n.link && linkHost(n.link) !== undefined) {
    const fallback: Flags = { wanted: false, opens };
    ({ opens } = await within(flags(), flagsTimeout, fallback));
  }
  await open(tapTarget(n, opens));
}
