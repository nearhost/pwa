<script lang="ts">
  // One file of a collection in its place: a picture or a video's still that opens the viewer, a
  // sound that plays here, or what went wrong. The place is the page's to give (Grid.svelte).
  import { goto } from '$app/navigation';
  import Icon from '#lib/ui/Icon.svelte';
  import type { MediaFile } from '#lib/files/model.js';
  import { isPlain } from './items.js';
  import { clock, usualRatio } from './layout.js';
  import Media from './Media.svelte';
  import Player, { type Place } from './Player.svelte';
  import Problem from './Problem.svelte';
  import type { failureText } from './problems.js';

  export interface Details {
    ratio?: { width: number; height: number };
    length?: number;
  }

  let {
    kind,
    caption,
    name,
    src,
    href,
    n,
    of,
    held,
    width,
    height,
    ratio,
    grows,
    load,
    length,
    from,
    problem,
    ondetails,
    onprogress,
    onready,
    onfail,
    onplace,
    onundecodable,
    onretry,
    onsound,
  }: {
    kind: MediaFile['Kind'];
    /** The agent's words, safe to show; the caption may be empty. */
    caption: string;
    name: string;
    src: string;
    /** The viewer's page for the file. */
    href: string;
    /** Which file it is, counting from 1, and of how many. */
    n: number;
    of: number;
    /** Out of sight and with no place yet, while it loads to learn the shape of it. */
    held: boolean;
    /** Its box in a row, in px; without a width it has the column's, and its height by its ratio. */
    width?: number;
    height: number;
    ratio: number;
    /** Whether it takes the rest of its row. */
    grows: boolean;
    /** Whether the file may load. */
    load: boolean;
    length?: number;
    /** Where a sound was as it failed. */
    from?: Place;
    problem?: ReturnType<typeof failureText>;
    ondetails: (details: Details) => void;
    /** More of it came. */
    onprogress: () => void;
    /** Its request is done. */
    onready: () => void;
    /** With a MediaError's code, where there is one. */
    onfail: (code?: number) => void;
    /** Where a sound is to be once it is loaded again. */
    onplace: (place: Place) => void;
    /** It was read, but has nothing this browser can show. */
    onundecodable: () => void;
    onretry: () => void;
    onsound: (on: boolean) => void;
  } = $props();

  const called = $derived(caption || name);
  const label = $derived(
    [caption, name, kind === 'video' && ['video', clock(length)].filter(Boolean).join(', ')]
      .filter(Boolean)
      .join(', '),
  );

  // The viewer's entry in the history says that the collection's is before it, after a reload too.
  function opened(e: MouseEvent) {
    if (!isPlain(e)) return;
    e.preventDefault();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the app's own path, escaped (collectionHref)
    void goto(href, { state: { fromCollection: true }, persistState: true });
  }

  // The place's size for a problem: in the column its width is that of the 16:9 height it is given.
  const placeWidth = $derived(width ?? height * usualRatio);
  const placeHeight = $derived(
    width !== undefined ? height : kind === 'audio' ? 96 : placeWidth / ratio,
  );

  // A problem that comes or goes takes what had the keyboard with it, and so does another go at a
  // sound, which has a new player: what is there now has it.
  let item: HTMLLIElement;
  let within = false;
  const state = $derived(`${src} ${problem?.title}`);
  $effect.pre(() => {
    void state;
    within = !!item?.contains(document.activeElement);
  });
  $effect(() => {
    void state;
    if (!within || item.contains(document.activeElement)) return;
    const next =
      item.querySelector<HTMLElement>('a, button') ?? item.querySelector('[data-problem]');
    (next as HTMLElement | null)?.focus({ preventScroll: true });
  });
</script>

{#snippet words()}
  <span class="words">
    {#if caption}<bdi class="caption">{caption}</bdi>{/if}
    <bdi class="name">{name}</bdi>
  </span>
{/snippet}

<li
  class:held
  class:grows
  class:column={width === undefined}
  style:width={width === undefined ? undefined : `${width}px`}
  style:--height={`${height}px`}
  style:--ratio={ratio}
  aria-setsize={of}
  aria-posinset={n}
  bind:this={item}
>
  {#if problem}
    <div class="place wrong" class:sound={kind === 'audio'} data-place>
      <Problem says={problem} width={placeWidth} height={placeHeight} {onretry} />
    </div>
    {@render words()}
  {:else if kind === 'audio'}
    <div class="place sound card" data-place>
      {#key src}<Player
          {src}
          name={called}
          {load}
          {from}
          {onprogress}
          {onready}
          {onfail}
          {onplace}
          {onsound}
        />{/key}
    </div>
    {@render words()}
  {:else}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the app's own path, escaped (collectionHref) -->
    <a {href} aria-label={label} onclick={opened}>
      <span class="place picture" data-place>
        {#if load}
          <Media {kind} {src} {ondetails} {onprogress} {onready} {onfail} {onundecodable} />
        {/if}
        {#if kind === 'video'}
          <span class="length"><Icon name="start" size={14} />{clock(length)}</span>
        {/if}
      </span>
      {@render words()}
    </a>
  {/if}
</li>

<style>
  li {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .grows {
    flex-grow: 1;
    max-width: calc(3 * var(--height));
  }

  .column {
    width: 100%;
  }

  /* It loads out of the way of the tiles that have their places. */
  .held {
    position: absolute;
    top: 0;
    left: 0;
    max-width: 100%;
    max-height: 100%;
    overflow: hidden;
    visibility: hidden;
  }

  a {
    display: flex;
    flex-direction: column;
    gap: 8px;
    border-radius: var(--nh-radius-m);
    color: inherit;
    text-decoration: none;
    transition: transform 150ms ease-out;
  }

  a:active {
    transform: scale(0.98);
  }

  a:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 4px;
  }

  .place {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    height: var(--height);
    border-radius: var(--nh-radius-m);
  }

  /* In the column a file has its own height, but a tall one leaves some of the page in view. */
  .column .place {
    height: auto;
    aspect-ratio: var(--ratio);
    max-height: 75svh;
  }

  .column .sound {
    height: 96px;
    aspect-ratio: auto;
  }

  /* What went wrong is there in full, whatever the size of the text. */
  .wrong {
    height: auto;
    min-height: var(--height);
  }

  .column .wrong {
    min-height: auto;
  }

  .column .sound.wrong {
    height: auto;
    min-height: 96px;
  }

  .card {
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  .picture {
    overflow: hidden;
    background: var(--nh-raised);
  }

  /* Over the picture, so that one the colour of the page still has an edge. */
  .picture::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 1px solid var(--pwa-picture-line);
    border-radius: inherit;
  }

  .length {
    position: absolute;
    left: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px 0 5px;
    border-radius: 999px;
    background: var(--pwa-on-picture-bg);
    color: var(--pwa-on-picture);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .words {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .caption {
    color: var(--nh-text);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .name {
    color: var(--nh-muted);
    font-family: var(--nh-font-mono);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
</style>
