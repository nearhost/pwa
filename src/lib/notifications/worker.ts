// What the service worker does with a push and with a tap on its notification. Apart from the
// worker's own file so that it can be tested; it touches no DOM.
import { ApiError, createClient, type Client } from '#lib/api/client.js';
import { isAppPath, linkHost, openQuery, withoutGo } from './links.js';
import { parsePush, shown } from './payload.js';
import { flags, keep, type Flags } from './stored.js';
import { within } from './within.js';

const list = '/notifications';
// The notification is showing by then: this only holds the worker alive for the write.
const keepTimeout = 5000;
// When the core is told of a tap, in ms after the one before: a phone's Wi-Fi or VPN may still be
// waking. And how long each try may take.
const tellAfter = [0, 2000, 5000];
const tellTimeout = 8000;
// A tap may open a window only for a short while after it: in Firefox, a second.
const flagsTimeout = 500;

/** The notification's page, which marks it as read once it shows it. */
const pageOf = (n: { id: string; core?: string }) => list + openQuery(n);

/**
 * Where a tap on the notification leads. With `&go` the page goes on to the external link of the
 * record with that ID: a page never takes a link from its own address.
 */
export function tapTarget(
  { id, core, link, cut }: { id: string; core?: string; link?: string; cut?: boolean },
  opens: Flags['opens'],
): string {
  const page = pageOf({ id, core });
  if (link && isAppPath(link)) return withoutGo(link);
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

/**
 * Opens what the notification leads to. One that leads past its own page is told to be read once
 * that has opened, as no page of the app may be there to do it.
 */
export async function onTap(
  notification: Pick<Notification, 'data' | 'close'>,
  open: (url: string) => Promise<unknown>,
  read: (id: string) => Promise<void> = tellRead,
): Promise<void> {
  notification.close();
  // An older worker's notification may carry other data, or none.
  const { id, core, link, cut } = (notification.data ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !id) {
    await open(list);
    return;
  }
  const n = {
    id,
    core: typeof core === 'string' ? core : undefined,
    link: typeof link === 'string' ? link : undefined,
    cut: cut === true,
  };
  // Only an external link is opened differently by them, so nothing else waits for them. 'safari'
  // is what works on every device.
  let opens: Flags['opens'] = 'safari';
  if (n.link && linkHost(n.link) !== undefined) {
    const fallback: Flags = { wanted: false, opens };
    ({ opens } = await within(flags(), flagsTimeout, fallback));
  }
  const target = tapTarget(n, opens);
  await open(target);
  const isOwn = target === pageOf(n) || target === `${pageOf(n)}&go`;
  if (!isOwn) await read(id);
}

/** Tells the core that the one with id is read, which tells every open app. Never rejects. */
export async function tellRead(id: string, client: () => Client = createClient): Promise<void> {
  for (const wait of tellAfter) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    // Each with a client of its own: one that waits for its session would hold up the next.
    const telling = client()
      .send('POST', '/v1/notifications/read', { ids: [id] })
      .then(
        () => true,
        // One the core refuses is no use to repeat.
        (error: unknown) => error instanceof ApiError && error.status < 500,
      );
    if (await within(telling, tellTimeout, false)) return;
  }
}
