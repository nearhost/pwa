<script lang="ts">
  // The bar above a collection and above one of its files: the way back, what is shown, and what
  // can be done with it.
  import type { Snippet } from 'svelte';
  import Icon from '#lib/ui/Icon.svelte';

  let {
    href,
    back,
    onback,
    title,
    low = false,
    sub,
    children,
  }: {
    /** Where Back leads, an address of the app's own, and what it is called. */
    href: string;
    back: string;
    onback?: (e: MouseEvent) => void;
    title: string;
    /** As low as it goes, for a screen that is. */
    low?: boolean;
    sub?: Snippet;
    children?: Snippet;
  } = $props();
</script>

<div class="bar" class:low>
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the app's own path, escaped -->
  <a class="back" data-back {href} aria-label={back} onclick={onback}>
    <Icon name="back" size={22} stroke={2} />
  </a>
  <div class="title">
    <h1><bdi>{title}</bdi></h1>
    {@render sub?.()}
  </div>
  {@render children?.()}
</div>

<style>
  .bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 64px;
    padding: 8px 12px;
    background: var(--nh-surface);
    border-bottom: 1px solid var(--nh-line);
  }

  .back {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: var(--nh-radius-m);
    color: var(--nh-text);
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  .back:hover {
    background: var(--nh-raised);
  }

  .back:active {
    transform: scale(0.96);
  }

  .back:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .title {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-family: var(--nh-font-body);
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 599px) {
    .bar {
      gap: 4px;
      padding: 8px;
    }
  }

  .bar.low {
    min-height: 0;
    padding-block: 4px;
  }
</style>
