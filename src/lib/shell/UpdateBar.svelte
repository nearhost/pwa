<script lang="ts">
  // A new version of the app is ready, or another tab moved to one: a slim bar below the header,
  // with Reload to take it now and Not now to hide it. See #lib/offline/update.ts for when it
  // shows. The live region is always there, so a screen reader announces the bar when it comes.
  import { onMount } from 'svelte';
  import { watchUpdates, type Offer, type Updates } from '#lib/offline/update.js';

  let offer = $state<Offer>('none');
  const message = $derived(
    offer === 'updated'
      ? 'Nearhost was updated in another tab.'
      : 'A new version of Nearhost is ready.',
  );
  let updates: Updates | undefined;

  onMount(() => {
    if (!('serviceWorker' in navigator)) return;
    let storage: Storage | undefined;
    try {
      storage = sessionStorage;
    } catch {
      storage = undefined;
    }
    updates = watchUpdates(
      {
        container: navigator.serviceWorker,
        document,
        reload: () => location.reload(),
        now: () => Date.now(),
        storage,
      },
      (o) => (offer = o),
    );
    return () => updates?.stop();
  });
</script>

<div role="status" class="live">
  {#if offer !== 'none'}
    <div class="update" data-update={offer}>
      <p>{message}</p>
      <div class="actions">
        <button type="button" class="reload" onclick={() => updates?.apply()}>Reload</button>
        <button type="button" class="later" onclick={() => updates?.dismiss()}>Not now</button>
      </div>
    </div>
  {/if}
</div>

<style>
  /* Its own height in the shell's column, below the header. */
  .live {
    flex: none;
  }

  .update {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 6px var(--nh-gutter);
    background: var(--nh-raised);
    border-bottom: 1px solid var(--nh-line);
    color: var(--nh-body);
    font-size: 14px;
  }

  p {
    margin: 0;
  }

  .actions {
    display: flex;
    gap: 4px;
  }

  button {
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .reload {
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  /* --nh-muted on --nh-raised: 7.2:1 dark, 6.3:1 light. */
  .later {
    background: transparent;
    color: var(--nh-muted);
  }

  button:focus-visible {
    outline: 2px solid var(--nh-text);
    outline-offset: 2px;
  }
</style>
