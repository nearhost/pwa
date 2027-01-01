<script lang="ts">
  // What a file's place says when it can't be shown. It fills the place, a flex box, which may
  // grow with it: words are never cut in one that can.
  import Icon from '#lib/ui/Icon.svelte';
  import type { failureText } from './problems.js';

  let {
    says,
    width,
    height,
    onretry,
  }: {
    says: ReturnType<typeof failureText>;
    /** The place's own size, in px, before it grows. */
    width: number;
    height: number;
    onretry: () => void;
  } = $props();

  const low = $derived(height <= 122);
  const small = $derived(height <= 162 || (height <= 212 && width <= 242));
</script>

<!-- Focus comes here when what had it is gone and there is nothing to press. -->
<div
  class="problem"
  class:small
  class:low
  role="group"
  aria-label={says.title}
  tabindex="-1"
  data-problem
>
  <div class="says">
    <span class="icon"><Icon name="warning" size={22} /></span>
    <p class="title">{says.title}</p>
    {#if says.hint}<p>{says.hint}</p>{/if}
    {#if says.retry}<button type="button" onclick={onretry}>Try again</button>{/if}
  </div>
</div>

<style>
  .problem {
    container-type: inline-size;
    align-self: stretch;
    display: flex;
    width: 100%;
    /* What the container's em is. */
    font-size: 14px;
    border: 1px dashed var(--nh-faint);
    border-radius: inherit;
  }

  .says {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: 6px;
    width: 100%;
    padding: 16px;
    overflow-y: auto;
    color: var(--nh-muted);
    text-align: center;
  }

  .icon {
    display: flex;
  }

  p {
    margin: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .title {
    color: var(--nh-text);
    font-weight: 600;
  }

  button {
    flex: none;
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  button:hover {
    background: var(--nh-raised);
  }

  button:active {
    transform: scale(0.96);
  }

  .problem:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  /* In a small place, such as a sound's on a phone, the words need the room. */
  .small .icon {
    display: none;
  }

  .small .says {
    gap: 4px;
    padding: 6px 12px;
  }

  /* A low one has the button beside the words, when they have room enough there for their size. */
  @container (min-width: 18em) {
    .low .says:has(p + p + button) {
      display: grid;
      grid-template-columns: 1fr auto;
      align-content: safe center;
      gap: 0 12px;
      line-height: 1.35;
      text-align: start;
    }

    .low .says:has(p + p + button) button {
      grid-area: 1 / 2 / span 2;
      align-self: center;
    }
  }
</style>
