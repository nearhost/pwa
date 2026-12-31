<script lang="ts">
  // Says what a notification's menu did, with Undo, above the sections' bar. The live region is
  // always there, so a screen reader hears what comes in it.
  import { onDestroy } from 'svelte';
  import Parts from './Parts.svelte';
  import { done, sayDone, stays, undoDone } from './done.svelte.js';

  let region = $state<HTMLElement>();

  $effect(() => {
    if (!done.last) return;
    let timer = setTimeout(function over() {
      if (done.last?.undo && region?.contains(document.activeElement))
        timer = setTimeout(over, stays);
      else sayDone(undefined);
    }, stays);
    return () => clearTimeout(timer);
  });
  onDestroy(() => sayDone(undefined));

  function undo() {
    // The button goes: the focus stays here, where the answer comes.
    if (region?.contains(document.activeElement)) region.focus();
    void undoDone();
  }
</script>

<div class="region" role="status" tabindex="-1" bind:this={region} data-done>
  {#if done.last}
    <div class="bar">
      <p><Parts parts={done.last.parts} /></p>
      {#if done.last.undo}<button type="button" onclick={undo}>Undo</button>{/if}
    </div>
  {/if}
</div>

<style>
  .region {
    position: sticky;
    bottom: calc(54px + var(--pwa-inset-bottom) + 12px);
    z-index: 1;
    margin-top: auto;
    border-radius: var(--nh-radius-l);
  }

  .region:focus {
    outline: none;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 4px 6px 4px 16px;
    box-sizing: border-box;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-l);
    background: var(--nh-raised);
    color: var(--nh-text);
    box-shadow: 0 8px 24px oklch(0 0 0 / 0.25);
  }

  p {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 6px 0;
    font-size: 14px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  button {
    flex: none;
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--nh-radius-m);
    background: none;
    color: var(--nh-accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
  }

  @media (min-width: 1024px) {
    .region {
      bottom: 20px;
    }
  }
</style>
