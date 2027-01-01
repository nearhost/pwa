// When a collection's files that failed are worth asking for again.
import { onMount, untrack } from 'svelte';
import { localOrigin } from '#lib/approvals/model.js';
import { appState, followStream } from '#lib/state.svelte.js';

/** Whether the machine a collection is on can be read now: this one always can. */
export function isConnected(server: string): boolean {
  return (
    server === '' ||
    server === localOrigin ||
    appState.state?.servers?.[server]?.status === 'connected'
  );
}

/**
 * How long the app may be out of view, in ms, before what it was loading is taken to be lost: a
 * device that sleeps ends its requests without a word.
 */
const awayLimit = 30_000;

/**
 * Calls again once the collection's server is back, and each time the app's stream opens anew, as
 * it does whenever the app comes back into view: then with lost when what the app asked for before
 * may never be answered, after a lost connection or awayLimit out of view. Called as a component
 * starts, for as long as it lasts.
 */
export function whenBack(server: () => string, again: (lost: boolean) => void): void {
  const connected = $derived(isConnected(server()));
  let was: boolean | undefined;
  // Until again has been told.
  let lost = false;
  function tell() {
    const all = lost;
    lost = false;
    again(all);
  }
  $effect(() => {
    // While the stream is lost, its opening tells.
    if (connected && was === false && !untrack(() => appState.lostSince)) untrack(tell);
    was = connected;
  });
  $effect(() => {
    if (appState.lostSince) lost = true;
  });
  onMount(() => {
    // By the clock on the wall, which goes on while a device sleeps.
    let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : undefined;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt ??= Date.now();
        return;
      }
      if (hiddenAt !== undefined && Date.now() - hiddenAt >= awayLimit) lost = true;
      hiddenAt = undefined;
    };
    // The network went and came, though the stream may not have noticed.
    const onOnline = () => (lost = true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);

    let telling = true;
    const stop = followStream((why) => {
      // Open already, as the component starts.
      if (why !== 'attached' || telling) return;
      if (connected) tell();
    });
    telling = false;
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  });
}
