<script lang="ts">
  // The frame of a setup form, as the canvas has it: full width inside the shell, a header of
  // Cancel, the title and (from 768px) the primary action; on a phone the primary action is in a
  // bar at the bottom instead. In landscape (1024px and up) the form has the aside beside it
  // (400 to 420px wide); in portrait and on a phone it stands alone and the aside follows it.
  // Cancel is a link, and the discard guard asks before it or any other navigation leaves a form
  // with changes.
  import type { Snippet } from 'svelte';
  import { appState } from '#lib/state.svelte.js';
  import DiscardGuard from './DiscardGuard.svelte';

  let {
    title,
    cancelHref,
    primary,
    dirty = false,
    onleave,
    aside,
    children,
  }: {
    title: string;
    /** Where Cancel goes, already resolved with `resolve()`. */
    cancelHref: string;
    primary: {
      label: string;
      disabled?: boolean;
      busy?: boolean;
      onclick: () => void;
    };
    /** There are changes to lose: leaving asks first. */
    dirty?: boolean;
    /** Leaving is being asked about: drop what was going on to save. */
    onleave?: () => void;
    aside?: Snippet;
    children: Snippet;
  } = $props();

  const off = $derived(!!primary.disabled || !!primary.busy);
  // Off while the connection isn't live: the form's connection notice says why.
  const describedBy = $derived(
    primary.disabled && appState.connection !== 'live' ? 'connection-reason' : undefined,
  );
</script>

<DiscardGuard {dirty} onask={onleave} />

<div class="setup" data-setup-page>
  <header class="top" data-setup-header>
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the caller resolved it -->
    <a class="cancel" href={cancelHref}>Cancel</a>
    <h1>{title}</h1>
    <button
      type="button"
      class="primary in-header"
      disabled={off}
      aria-busy={primary.busy ? true : undefined}
      aria-describedby={describedBy}
      onclick={primary.onclick}
    >
      {primary.label}
    </button>
  </header>

  <div class="cols">
    <div class="form">{@render children()}</div>
    {#if aside}<aside class="aside">{@render aside()}</aside>{/if}
  </div>

  <div class="bottom" data-setup-bottom>
    <button
      type="button"
      class="primary"
      disabled={off}
      aria-busy={primary.busy ? true : undefined}
      aria-describedby={describedBy}
      onclick={primary.onclick}
    >
      {primary.label}
    </button>
  </div>
</div>

<style>
  .setup {
    display: flex;
    flex-direction: column;
    gap: 20px;
    max-width: 1100px;
    margin: 0 auto;
    /* So the bottom bar sits at the bottom of a short form: the screen less the shell's band,
       header, gutters and bottom inset. */
    min-height: calc(
      100dvh - var(--pwa-band) - 65px - 2 * var(--nh-gutter) - var(--pwa-inset-bottom)
    );
  }

  .top {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  h1 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-family: var(--nh-font-display);
    font-size: 22px;
    font-weight: 600;
    text-align: center;
    overflow-wrap: anywhere;
  }

  .cancel,
  .primary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    min-width: 44px;
    padding: 0 16px;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    transition:
      transform 150ms ease-out,
      opacity 150ms ease-out;
  }

  .cancel {
    border: 1px solid var(--nh-line);
    background: none;
    color: var(--nh-text);
  }

  .primary {
    border: 0;
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  .cancel:active,
  .primary:active:not(:disabled) {
    transform: scale(0.96);
  }

  .cancel:focus-visible,
  .primary:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .primary:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .primary[aria-busy='true'] {
    cursor: progress;
  }

  .cols {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .form,
  .aside {
    min-width: 0;
  }

  /* The bottom bar is the phone's; the header's button takes over from 768px. */
  .in-header {
    display: none;
  }

  .bottom {
    position: sticky;
    bottom: 0;
    z-index: 1;
    /* The bar reaches into the page's gutter and the shell's bottom inset, so nothing shows below. */
    margin: auto calc(-1 * var(--nh-gutter)) calc(-1 * (var(--nh-gutter) + var(--pwa-inset-bottom)));
    padding: 12px var(--nh-gutter) max(12px, var(--pwa-inset-bottom));
    background: var(--nh-surface);
    border-top: 1px solid var(--nh-line);
  }

  .bottom .primary {
    width: 100%;
  }

  @media (min-width: 768px) {
    .in-header {
      display: inline-flex;
    }

    .bottom {
      display: none;
    }
  }

  @media (min-width: 1024px) {
    .cols {
      flex-direction: row;
      align-items: flex-start;
      gap: 32px;
    }

    .form {
      flex: 1;
    }

    .aside {
      flex: none;
      width: clamp(400px, 36%, 420px);
    }
  }
</style>
