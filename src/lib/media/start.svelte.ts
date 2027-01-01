import { onDestroy, untrack } from 'svelte';
import { whenBack } from '#lib/files/back.svelte.js';
import { Loads } from './loads.svelte.js';

/**
 * The loading of a collection's files for a page, from when it starts until it is left: srcs are
 * the addresses there are, and server is where the files are. What failed or was lost is loaded
 * again once it may be there, and nothing starts while the page can't be seen.
 */
export function startLoads(server: () => string, srcs: () => string[]): Loads {
  const loads = new Loads();
  $effect(() => {
    const now = srcs();
    untrack(() => loads.keep(now));
  });
  // Before any is wanted, as the page may open out of view.
  $effect(() => {
    const seen = () => loads.show(document.visibilityState === 'visible');
    untrack(seen);
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  });
  whenBack(server, (lost) => loads.restart(lost));
  onDestroy(() => loads.stop());
  return loads;
}
