<script lang="ts">
  // Why a press on an answer was dropped. It lies over the page, at the edge the answers are
  // further from, so it is in view wherever they are and moves none of them.
  import type { Steady } from './steady.svelte.js';

  let { steady }: { steady: Steady } = $props();
</script>

{#if steady.text}
  <div class="dropped" data-at={steady.at}><p role="alert">{steady.text}</p></div>
{/if}

<style>
  .dropped {
    position: fixed;
    z-index: 5;
    left: calc(env(safe-area-inset-left, 0px) + 12px);
    right: calc(env(safe-area-inset-right, 0px) + 12px);
    display: flex;
    justify-content: center;
    /* An answer under it can still be pressed. */
    pointer-events: none;
  }

  /* Below the band and the header with its border. */
  .dropped[data-at='top'] {
    top: calc(var(--pwa-band) + 65px + 8px);
  }

  .dropped[data-at='bottom'] {
    bottom: calc(var(--pwa-inset-bottom) + 8px);
  }

  p {
    margin: 0;
    max-width: 560px;
    padding: 10px 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-l);
    background: var(--nh-raised);
    box-shadow: var(--pwa-card);
    color: var(--nh-text);
    font-size: 14px;
    line-height: 1.4;
    text-align: center;
  }

  /* Above the sections, which are at the bottom here. */
  @media (max-width: 1023px) {
    .dropped[data-at='bottom'] {
      bottom: calc(54px + var(--pwa-inset-bottom) + 8px);
    }
  }
</style>
