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
 * Calls again once the collection's server is back, and once the app is back with the core. Called
 * as a component starts, for as long as it lasts.
 */
export function whenBack(server: () => string, again: () => void): void {
  const connected = $derived(isConnected(server()));
  let was = false;
  $effect(() => {
    if (connected && !was) untrack(again);
    was = connected;
  });
  // The stream says so even when the app was only out of view, where the connection says live
  // throughout.
  onMount(() =>
    followStream((why) => {
      if (why === 'attached' && connected) again();
    }),
  );
}
