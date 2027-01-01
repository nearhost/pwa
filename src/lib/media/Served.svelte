<script lang="ts">
  // A collection while it is served, and what its page and its viewer say until then or after.
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import type { Collection } from '#lib/files/model.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import { appState } from '#lib/state.svelte.js';
  import Missing from './Missing.svelte';

  let {
    id,
    found,
    machine,
    says = false,
    children,
  }: {
    id: string;
    found: Collection | undefined;
    machine: string;
    /** Whether the notice of the connection is read out, where no header does so. */
    says?: boolean;
    children: Snippet<[Collection]>;
  } = $props();

  // How long files that were just allowed may take to appear in the state before the page says that
  // they aren't served.
  const openingWait = 5000;

  // The collection that there is no more waiting for: it was here, or its time is up.
  let settled = $state<string>();
  const opening = $derived(!found && !!page.state.opening && settled !== id);
  $effect(() => {
    if (found) settled = found.ID;
  });
  $effect(() => {
    if (!opening) return;
    const waited = id;
    const timer = setTimeout(() => (settled = waited), openingWait);
    return () => clearTimeout(timer);
  });
</script>

<div class="served">
  <div class="connection" role={says ? 'status' : undefined}>
    <ConnectionNotice waits="reading" />
  </div>

  {#if !appState.state}
    <p class="quiet" role="status">
      {appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}
    </p>
  {:else if opening}
    <p class="quiet" role="status">Opening…</p>
  {:else if !found}
    <Missing
      says="These files aren’t served any more"
      href={resolve('/files')}
      link="Go to files"
    />
  {:else}
    {#key found.ID}{@render children(found)}{/key}
  {/if}
</div>

<style>
  .served {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .connection > :global(.notice) {
    margin: 12px 12px 0;
  }

  .quiet {
    margin: 0;
    padding: 20px;
    color: var(--nh-muted);
  }
</style>
