<script lang="ts">
  // The files of a set as a row of small pictures, to go to any of them from the one in view. The
  // pictures are the files themselves, so only those near the part of the row in view are wanted.
  import { onDestroy, tick, untrack } from 'svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import { isPlain, type Item } from './items.js';
  import type { Size } from './kept.js';
  import { thumbRatio } from './layout.js';
  import type { Loads } from './loads.svelte.js';
  import Media from './Media.svelte';

  let {
    items,
    at,
    loads,
    stillOf,
    sizeOf,
    onsize,
    onnear,
    onopen,
  }: {
    items: Item[];
    /** Which of them is in view, from 0. */
    at: number;
    loads: Loads;
    /** What a file's small picture loads by. */
    stillOf: (item: Item) => string;
    sizeOf: (item: Item) => Size | undefined;
    onsize: (item: Item, size: Size) => void;
    /** Told which are near the part in view, the nearest to the file in view first. */
    onnear: (near: Item[]) => void;
    /** Asks for a file by its number, from 1. */
    onopen: (n: number) => void;
  } = $props();

  // How far out of view a video still has its small picture, in px: about two of them. A device has
  // only so many videos at once.
  const beside = 112;

  let row = $state<HTMLElement>();
  let width = $state(0);

  // As first known, for good: one that took another width would move the rest from under a tap.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing shows a change of it
  const ratios = new Map<string, number>();
  function ratioOf(item: Item): number {
    const known =
      ratios.get(item.key) ??
      thumbRatio(
        item.kind,
        untrack(() => sizeOf(item)),
      );
    ratios.set(item.key, known);
    return known;
  }

  function look() {
    if (!row || width === 0) return;
    const view = row.getBoundingClientRect();
    const near = [];
    for (const [i, item] of items.entries()) {
      const box = row.children[i]?.getBoundingClientRect();
      if (!box) return;
      const off = Math.max(0, box.left - view.right, view.left - box.right);
      const video = item.kind === 'video';
      if (off < (video ? beside : width / 2)) near.push({ item, from: Math.abs(i - at) });
      else if (video) loads.forget(stillOf(item));
    }
    onnear(near.sort((a, b) => a.from - b.from).map(({ item }) => item));
  }

  // The items are others each time anything comes from the core, with other addresses perhaps.
  $effect(() => {
    void items;
    void tick().then(look);
  });
  // The file in view is in the middle, as far as the row goes, until someone scrolls it.
  const arranged = $derived(`${width} ${items[at].key} ${items.map(({ key }) => key).join('\n')}`);
  $effect(() => {
    void arranged;
    void tick().then(() => {
      const thumb = row?.children[at];
      if (!row || !thumb) return;
      const [view, box] = [row.getBoundingClientRect(), thumb.getBoundingClientRect()];
      row.scrollLeft += box.left + box.width / 2 - (view.left + view.width / 2);
      look();
    });
  });

  // Not with each step of a scroll, which would ask for files it only passes.
  let due: ReturnType<typeof setTimeout> | undefined;
  function scrolled() {
    due ??= setTimeout(() => {
      due = undefined;
      look();
    }, 100);
  }
  onDestroy(() => clearTimeout(due));
</script>

<nav aria-label="Files" bind:this={row} bind:clientWidth={width} onscroll={scrolled}>
  {#each items as item, i (item.key)}
    {@const still = stillOf(item)}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- the app's own path, escaped (collectionHref) -->
    <a
      href={item.href}
      aria-label={item.called}
      aria-current={i === at ? 'true' : undefined}
      style:--ratio={ratioOf(item)}
      onclick={(e) => {
        if (!isPlain(e)) return;
        e.preventDefault();
        onopen(item.n);
      }}
    >
      {#if item.kind === 'audio'}
        <Icon name="audio" size={22} />
      {:else if loads.has(still)}
        <Media
          kind={item.kind}
          src={loads.address(still)}
          ondetails={({ ratio }) => onsize(item, ratio)}
          onprogress={() => loads.moved(still)}
          onready={() => loads.ready(still)}
          onfail={(code) => void loads.fail(still, code)}
          onundecodable={() => loads.undecodable(still)}
        />
      {:else if loads.get(still).phase === 'failed'}
        <Icon name="warning" size={20} />
      {/if}
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  {/each}
</nav>

<style>
  nav {
    --thumb: 60px;
    --widest: 96px;
    flex: none;
    display: flex;
    justify-content: safe center;
    gap: 8px;
    padding: 14px 16px calc(14px + var(--pwa-inset-bottom));
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    background: var(--nh-surface);
    border-top: 1px solid var(--nh-line);
  }

  a {
    --fit: cover;
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: clamp(44px, var(--thumb) * var(--ratio), var(--widest));
    height: var(--thumb);
    border-radius: var(--nh-radius-s);
    background: var(--nh-raised);
    color: var(--nh-text);
    overflow: hidden;
    opacity: 0.72;
    transition: opacity 150ms ease-out;
  }

  a:hover,
  a[aria-current] {
    opacity: 1;
  }

  a[aria-current] {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  /* Another line than the one that says which is in view. */
  a:focus-visible {
    opacity: 1;
    outline: 2px solid var(--nh-text);
    outline-offset: 2px;
  }

  @media (max-width: 599px) {
    nav {
      --thumb: 48px;
      --widest: 48px;
      padding: 12px 8px calc(12px + var(--pwa-inset-bottom));
    }
  }
</style>
