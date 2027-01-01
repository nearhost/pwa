<script lang="ts">
  // One file of a collection at a time, as large as there is room for, with a strip of the others.
  // The file in view loads before all else; the strip's small pictures come after it, and wait
  // while it plays. A picture is zoomed and moved with the fingers, and a swipe leads to the next.
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import Icon from '#lib/ui/Icon.svelte';
  import { whereOf } from '#lib/documents/model.js';
  import { isConnected } from '#lib/files/back.svelte.js';
  import type { Collection } from '#lib/files/model.js';
  import { Gestures, type Gesture, type View } from './gestures.js';
  import type { Item } from './items.js';
  import { keptOf, type Size } from './kept.js';
  import { fitted, stallAfter } from './layout.js';
  import Media from './Media.svelte';
  import Player, { type Place } from './Player.svelte';
  import Problem from './Problem.svelte';
  import { failureOf, failureText } from './problems.js';
  import { startLoads } from './start.svelte.js';
  import Strip from './Strip.svelte';

  let {
    collection,
    items,
    at,
    machine,
    phone,
    short,
    onmove,
    onopen,
  }: {
    collection: Collection;
    items: Item[];
    /** Which of them is in view, from 0. */
    at: number;
    machine: string;
    /** A narrow screen, and one too low for more than the file. */
    phone: boolean;
    short: boolean;
    /** Asks for the file by that many further on. */
    onmove: (by: 1 | -1) => void;
    /** Asks for a file by its number, from 1. */
    onopen: (n: number) => void;
  } = $props();

  // The lowest part of a video, in px, where a finger is for its controls.
  const controls = 72;

  const item = $derived(items[at]);
  // The item is another object each time anything comes from the core. What is to last as long as
  // the file does goes by these, which are the same until it is another.
  const src = $derived(item.src);
  const kind = $derived(item.kind);

  // A video's small picture is a request of its own, and so has an address of its own.
  const stillOf = (t: Item) => (t.kind === 'video' ? `${t.src}&still=1` : t.src);
  const loads = startLoads(
    () => collection.Server,
    () => [...new Set(items.flatMap((t) => [t.src, stillOf(t)]))],
  );
  const phase = $derived(loads.get(item.src).phase);

  // By key, with what the collection's page knows already.
  const kept = untrack(() => keptOf(collection.ID));
  const sizes = new SvelteMap<string, Size>(kept.sizes);
  function sized({ key }: Item, size: Size) {
    sizes.set(key, size);
    kept.sizes.set(key, size);
  }

  // The address of the one that plays.
  let playing = $state<string>();
  function plays(on: boolean) {
    // It may be gone already as it says so.
    if (!on && playing) loads.sound(playing, false);
    playing = on ? item.src : undefined;
    if (on) loads.sound(item.src, true);
  }
  // Where a sound or a video was as it failed, by address.
  const left = new SvelteMap<string, Place>();
  const stopped = new SvelteMap<string, number>();

  // One that is left has no element any more, and loads again when it is gone back to.
  $effect(() => {
    const left = src;
    if (kind !== 'image') return () => loads.forget(left);
  });

  // The strip waits for the file in view, but not for good for one that may never come.
  let late = $state<string>();
  $effect(() => {
    const waited = src;
    const timer = setTimeout(() => (late = waited), stallAfter);
    return () => clearTimeout(timer);
  });
  const others = $derived(
    !playing && (phase === 'loaded' || phase === 'failed' || late === item.src),
  );
  let near = $state.raw<Item[]>([]);
  $effect(() => {
    const srcs = [item.src];
    if (others && !short) srcs.push(...near.filter((t) => t.kind !== 'audio').map(stillOf));
    untrack(() => loads.want([...new Set(srcs)]));
  });

  const problem = $derived.by(() => {
    const { phase, status, fault } = loads.get(item.src);
    if (phase !== 'failed') return undefined;
    const failure = failureOf(status, isConnected(collection.Server), fault);
    return failureText(failure, item.kind, whereOf(collection.Server, machine));
  });

  let stage = $state<HTMLElement>();
  let place = $state<HTMLElement>();
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  const arrows = $derived(!phone && !short);
  const room = $derived({
    width: stageWidth - (arrows ? 2 * 88 : 0),
    height: stageHeight - (arrows ? 2 * 20 : 0),
  });
  const box = $derived(fitted(sizes.get(item.key), room, phone || item.kind === 'video'));

  const whole: View = { scale: 1, x: 0, y: 0 };
  let view = $state.raw(whole);
  let gestures = new Gestures({ width: 0, height: 0 });
  // The fingers, or the mouse, that are down.
  let down = $state(0);
  const zooms = $derived(item.kind === 'image' && phase === 'loaded');
  // Another file, or the same in another element: the fingers on the one before won't be heard of.
  const subject = $derived(`${zooms} ${!!problem} ${loads.address(src)} ${item.key}`);
  $effect.pre(() => {
    void subject;
    gestures = untrack(() => new Gestures(box, { stage: stageWidth, zooms }));
    view = whole;
    down = 0;
  });
  $effect.pre(() => {
    const [now, width] = [box, stageWidth];
    view = untrack(() => gestures.resize(now, width).view);
  });

  function pointOf(e: PointerEvent): [number, number] {
    const at = place?.getBoundingClientRect();
    return [e.clientX - (at?.left ?? 0), e.clientY - (at?.top ?? 0)];
  }
  function pressed(e: PointerEvent) {
    // The first finger there is: any before it is gone, though its end never came.
    if (e.isPrimary) {
      gestures.clear();
      down = 0;
    }
    const on = e.target as Element;
    if (on.closest('button, input')) return;
    const mouse = e.pointerType === 'mouse';
    if (mouse && (!zooms || e.button !== 0)) return;
    const video = on.closest('video');
    if (video && e.clientY > video.getBoundingClientRect().bottom - controls) return;
    // A finger is its target's by itself.
    if (mouse) stage?.setPointerCapture(e.pointerId);
    down++;
    gestures.down(e.pointerId, ...pointOf(e), e.timeStamp);
  }
  function dragged(e: PointerEvent) {
    if (down > 0) view = gestures.drag(e.pointerId, ...pointOf(e), e.timeStamp).view;
  }
  function lifted(e: PointerEvent, done: () => Gesture) {
    if (down === 0) return;
    const gesture = done();
    down = gestures.fingers;
    view = gesture.view;
    // A mouse has the buttons for it.
    if (gesture.move && e.pointerType !== 'mouse') onmove(gesture.move === 'next' ? 1 : -1);
  }

  function keyed(e: KeyboardEvent) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !zooms) return;
    // Plus is above the equals sign on many a keyboard.
    const way = ({ '+': 1, '=': 1, '-': -1 } as const)[e.key];
    if (!way && e.key !== '0') return;
    e.preventDefault();
    view = (way ? gestures.step(way) : gestures.fit()).view;
  }

  // What had the keyboard may go, as Try again does once it is pressed: the stage has it then, and
  // not a player, where the arrow keys would no longer move on.
  let within = false;
  const shown = $derived(`${item.src} ${problem?.title}`);
  $effect.pre(() => {
    void shown;
    within = !!stage?.contains(document.activeElement);
  });
  $effect(() => {
    void shown;
    if (!within) return;
    const again = stage?.querySelector<HTMLElement>('[data-problem] button');
    if (document.activeElement === stage) again?.focus({ preventScroll: true });
    else if (!stage?.contains(document.activeElement))
      (again ?? stage)?.focus({ preventScroll: true });
  });

  // What moving on changes is said, and what went wrong.
  const opened = untrack(() => item.key);
  let moved = $state(false);
  $effect(() => {
    if (item.key !== opened) moved = true;
  });
  const said = $derived(
    [moved && `${at + 1} of ${items.length}, ${item.called}`, problem?.title]
      .filter(Boolean)
      .join('. '),
  );
</script>

<p class="visually-hidden" role="status">{said}</p>

<svelte:window onkeydown={keyed} />

<!-- All that the pointer does here the buttons, the strip or the keys do too, but for moving a
     zoomed picture about. What it holds says its own name. -->
<div
  class="stage"
  data-stage
  class:arrows
  class:clear={short && item.kind !== 'image'}
  role="group"
  aria-label="File in view"
  tabindex="-1"
  bind:this={stage}
  bind:clientWidth={stageWidth}
  bind:clientHeight={stageHeight}
  onpointerdown={pressed}
  onpointermove={dragged}
  onpointerup={(e) => lifted(e, () => gestures.up(e.pointerId, e.timeStamp))}
  onpointercancel={(e) => lifted(e, () => gestures.cancel(e.pointerId))}
>
  {#if problem}
    <div class="problem" bind:this={place}>
      <Problem
        says={problem}
        width={stageWidth - (arrows ? 176 : 32)}
        height={stageHeight - (arrows ? 40 : 32)}
        onretry={() => loads.retry(item.src)}
      />
    </div>
  {:else if item.kind === 'audio'}
    <div class="sound" bind:this={place}>
      {#key loads.address(item.src)}
        <Player
          src={loads.address(item.src)}
          name={item.called}
          load={loads.has(item.src)}
          from={left.get(item.src)}
          onprogress={() => loads.moved(item.src)}
          onready={() => loads.ready(item.src)}
          onfail={(code) => void loads.fail(item.src, code)}
          onplace={(where) => left.set(item.src, where)}
          onsound={plays}
        />
      {/key}
    </div>
  {:else}
    {#key item.key}
      <div
        class="place"
        class:film={item.kind === 'video'}
        class:phone
        class:waits={phase !== 'loaded'}
        style:width={`${box.width}px`}
        style:height={`${box.height}px`}
        bind:this={place}
      >
        <!-- A mouse moves the picture about, and doesn't take it along. -->
        <div
          class="picture"
          class:zoomed={view.scale > 1}
          class:held={down > 0}
          style:transform={view.scale > 1
            ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
            : undefined}
          role="presentation"
          ondragstart={(e) => e.preventDefault()}
        >
          {#if loads.has(item.src)}
            <Media
              kind={item.kind}
              src={loads.address(item.src)}
              alt={item.called}
              controls
              from={stopped.get(item.src)}
              ondetails={({ ratio }) => sized(item, ratio)}
              onprogress={() => loads.moved(item.src)}
              onready={() => loads.ready(item.src)}
              onfail={(code) => void loads.fail(item.src, code)}
              onundecodable={() => loads.undecodable(item.src)}
              onplaying={plays}
              onplace={(where) => stopped.set(item.src, where)}
            />
          {/if}
        </div>
      </div>
    {/key}
  {/if}

  {#if arrows}
    <button
      type="button"
      class="previous"
      aria-label="Previous file"
      aria-disabled={at === 0}
      onclick={() => onmove(-1)}
    >
      <Icon name="back" size={22} stroke={2} />
    </button>
    <button
      type="button"
      class="next"
      aria-label="Next file"
      aria-disabled={at === items.length - 1}
      onclick={() => onmove(1)}
    >
      <Icon name="forward" size={22} stroke={2} />
    </button>
  {/if}
</div>

{#if phone && !short}<p class="count">{at + 1} of {items.length}</p>{/if}

{#if !short}
  <Strip
    {items}
    {at}
    {loads}
    {stillOf}
    sizeOf={({ key }) => sizes.get(key)}
    onsize={sized}
    onnear={(now) => (near = now)}
    {onopen}
  />
{/if}

<style>
  .stage {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    overflow: hidden;
    /* A swipe over a video or a sound is ours too; the page's own zoom stays. */
    touch-action: pan-y pinch-zoom;
    user-select: none;
  }

  /* A player's controls are above the home indicator, where the strip isn't there to be so. */
  .clear {
    margin-bottom: var(--pwa-inset-bottom);
  }

  /* It is no control, and only holds the keyboard's place. */
  .stage:focus {
    outline: none;
  }

  .place {
    position: relative;
    flex: none;
    border-radius: var(--nh-radius-s);
  }

  .film {
    border-radius: var(--nh-radius-m);
  }

  .phone {
    border-radius: 0;
  }

  .waits {
    background: var(--nh-raised);
  }

  .picture {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    overflow: hidden;
    transition: transform 200ms ease-out;
  }

  .held {
    transition: none;
  }

  .picture :global(img) {
    touch-action: none;
  }

  /* Its corners are out of sight, or would grow with it. */
  .zoomed {
    border-radius: 0;
    cursor: grab;
  }

  .zoomed.held {
    cursor: grabbing;
  }

  /* Over the picture, so that one the colour of the page still has an edge. */
  .place:not(.phone) .picture:not(.zoomed)::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 1px solid var(--pwa-picture-line);
    border-radius: inherit;
    pointer-events: none;
  }

  .problem {
    display: flex;
    width: calc(100% - 32px);
    height: calc(100% - 32px);
    border-radius: var(--nh-radius-m);
  }

  .arrows .problem {
    width: calc(100% - 176px);
    height: calc(100% - 40px);
  }

  .sound {
    display: flex;
    align-items: center;
    width: min(480px, 100% - 32px);
    height: 96px;
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  .arrows .sound {
    width: min(480px, 100% - 176px);
  }

  button {
    position: absolute;
    top: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    margin-top: -24px;
    padding: 0;
    border: 1px solid var(--nh-line);
    border-radius: 999px;
    background: var(--nh-surface);
    color: var(--nh-text);
    cursor: pointer;
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  .previous {
    left: 16px;
  }

  .next {
    right: 16px;
  }

  button:hover:not([aria-disabled='true']) {
    background: var(--nh-raised);
  }

  button:active:not([aria-disabled='true']) {
    transform: scale(0.96);
  }

  button[aria-disabled='true'] {
    color: var(--nh-faint);
    cursor: default;
    opacity: 0.5;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .count {
    flex: none;
    margin: 0;
    padding: 14px 0;
    color: var(--nh-muted);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  @media (prefers-reduced-motion: reduce) {
    .picture {
      transition: none;
    }
  }
</style>
