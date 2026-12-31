// Tells the core whether the app is open and in view on this device, so that it gives the app a
// notification to show before it pushes it. The core believes that for 45 seconds, which covers a
// phone that freezes the page without a word. Only a device that is pushed to says it.
import { apiClient, appState, followStream } from '#lib/state.svelte.js';
import { push } from './push.svelte.js';

/** How often an app that stays in view says so. */
export const presenceEvery = 30_000;

let timer: ReturnType<typeof setTimeout> | undefined;
// Whether the core was told that it is in view, and not since that it isn't.
let told = false;

/** Says it as the stream attaches and while the app stays in view, until the returned function is called. */
export function startPresence(): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') gone();
  };
  // In view again, the stream attaches anew, and that says it; but not after a pagehide alone.
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) sayPresence();
  };
  const stop = followStream((why) => {
    if (why === 'attached') sayPresence();
  });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', gone);
  window.addEventListener('pageshow', onPageShow);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', gone);
    window.removeEventListener('pageshow', onPageShow);
    clearTimeout(timer);
    told = false;
  };
}

/**
 * Says that the app is in view, now and from now on, if it is, takes pushes and has a stream to be
 * given notifications on; or stops saying it. For when any of these changes.
 */
export function sayPresence() {
  clearTimeout(timer);
  if (push.state !== 'on') told = false;
  if (push.state !== 'on' || document.visibilityState !== 'visible') return;
  // The next stream to attach says it.
  if (appState.connection !== 'live') return;
  told = true;
  void tell(true);
  timer = setTimeout(sayPresence, presenceEvery);
}

function gone() {
  clearTimeout(timer);
  if (!told) return;
  told = false;
  void tell(false);
}

async function tell(visible: boolean): Promise<void> {
  try {
    // The page may be gone before the answer.
    const options = visible ? undefined : { keepalive: true };
    await apiClient().send('POST', '/v1/notifications/presence', { visible }, options);
  } catch {
    // Not told, the core pushes, which is right for an app it can't hear.
  }
}
