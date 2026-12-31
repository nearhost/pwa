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
 * Calls again once the collection's server is back, and once the app is back with the core: then
 * with reattached, since what the app asked for before may never be answered. The stream's first
 * opening is no such return. Called as a component starts, for as long as it lasts.
 */
export function whenBack(server: () => string, again: (reattached: boolean) => void): void {
  const connected = $derived(isConnected(server()));
  let was: boolean | undefined;
  $effect(() => {
    if (connected && was === false) untrack(() => again(false));
    was = connected;
  });
  // Until the stream has opened, or was lost, what loads was asked for as the app itself started.
  let starting = appState.connection === 'connecting' && !appState.lostSince;
  $effect(() => {
    if (appState.lostSince) starting = false;
  });
  // The stream says so even when the app was only out of view, where the connection says live
  // throughout.
  onMount(() => {
    let telling = true;
    const stop = followStream((why) => {
      // Open already, as the component starts.
      if (why !== 'attached' || telling) return;
      const reattached = !starting;
      starting = false;
      if (connected) again(reattached);
    });
    telling = false;
    return stop;
  });
}
