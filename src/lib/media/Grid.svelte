<script lang="ts">
  // A collection's files on one page: rows of one height, or one column on a phone. They may be
  // large and come over SSH, so few load at once, and only those within a screen of what is in
  // view. A file is shown once its shape is known, or it has had its time, and keeps that place.
  import { onDestroy, tick, untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { whereOf } from '#lib/documents/model.js';
  import { isConnected } from '#lib/files/back.svelte.js';
  import type { Collection } from '#lib/files/model.js';
  import { itemsOf, type Item } from './items.js';
  import { keptOf, type Looking } from './kept.js';
  import {
    ahead,
    gridOf,
    keptTop,
    settleAfter,
    settledCount,
    tileRatio,
    usualRatio,
  } from './layout.js';
  import { allShown, failedCount, failureOf, failureText } from './problems.js';
  import type { Place } from './Player.svelte';
  import { startLoads } from './start.svelte.js';
  import Tile, { type Details } from './Tile.svelte';

  let { collection, machine }: { collection: Collection; machine: string } = $props();

  // The narrowest tile of a row: a tall picture's words need this much.
  const narrowest = 180;
  // The words below a tile and the space to the next, about.
  const below = 65;

  const tiles = $derived(itemsOf(collection));

  // The ratios of the tiles that have a place, by key: once there, it's theirs for good.
  const places = new SvelteMap<string, number>();

  // Back from the viewer the page is as it was, and has the file looked at last, which may come
  // after all that had a place: those before it take theirs without more waiting.
  const kept = untrack(() => keptOf(collection.ID));
  let last = kept.last;
  kept.last = undefined;
  const back = last !== undefined;
  if (back) {
    for (const [key, ratio] of kept.places) places.set(key, ratio);
    const to = untrack(() => tiles.findIndex((t) => t.key === last));
    for (const { key, kind } of untrack(() => tiles.slice(0, to + 1))) {
      if (places.has(key)) continue;
      const size = kind === 'audio' ? undefined : kept.sizes.get(key);
      places.set(key, size ? tileRatio(size.width, size.height) : usualRatio);
    }
  }
  // Those within a screen of what is in view, by key.
  const near = new SvelteSet<string>();
  // By address: how its loading goes, what is known of it, and whether it has had its time.
  const loads = startLoads(
    () => collection.Server,
    () => tiles.map((t) => t.src),
  );
  const details = new SvelteMap<string, Details>();
  const waited = new SvelteSet<string>();
  // Where a sound was as it failed, by address.
  const left = new SvelteMap<string, Place>();

  let list = $state<HTMLUListElement>();
  let outerWidth = $state(0);
  let outerHeight = $state(0);
  const grid = $derived(gridOf(outerWidth - 48));
  const column = $derived(grid.across === 1);
  const rowHeight = $derived(column ? ((outerWidth - 32) * 9) / 16 : grid.height);

  function ratioOf(t: Item): number | undefined {
    const size = details.get(t.src)?.ratio;
    return (
      places.get(t.key) ??
      (t.kind === 'audio' ? usualRatio : size && tileRatio(size.width, size.height))
    );
  }
  const shown = $derived(
    outerWidth === 0
      ? 0
      : settledCount(
          tiles.map((t) => ({
            ratio: ratioOf(t),
            failed: ['failed', 'asking'].includes(loads.get(t.src).phase),
            waited: waited.has(t.src) ? settleAfter : 0,
            placed: places.has(t.key),
          })),
        ),
  );
  $effect(() => {
    for (const t of tiles.slice(0, shown)) {
      if (places.has(t.key)) continue;
      places.set(t.key, ratioOf(t) ?? usualRatio);
      // Until it has been looked at, so that one shown while it loads goes on loading.
      near.add(t.key);
    }
  });

  // How much room there is after the last tile, within a screen of what is in view, for those that
  // have no place yet.
  let room = $state(0);
  // How far each is from being in view, in px.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read as loads are chosen, no more
  const away = new Map<string, number>();
  // The keys of the tiles that are drawn, in order.
  let drawn: string[] = [];
  function look() {
    if (!list || outerHeight === 0) return;
    drawn = tiles.slice(0, shown).map((t) => t.key);
    const top = list.getBoundingClientRect().top;
    let end = 0;
    for (const [i, t] of tiles.slice(0, shown).entries()) {
      const box = list.children[i]?.getBoundingClientRect();
      if (!box) return;
      const [from, to] = [box.top - top, box.bottom - top];
      const off = Math.max(0, from - outerHeight, -to);
      away.set(t.key, off);
      if (off < outerHeight) near.add(t.key);
      else near.delete(t.key);
      // A device has only so many videos at once. Its place stays, and it loads again when near.
      if (t.kind === 'video' && off > 3 * outerHeight) loads.forget(t.src);
      end = Math.max(end, to);
    }
    room = 2 * outerHeight - end;
    mark();
  }

  // What the reader looks at: the tiles in view, first to last, and where each is. When the tiles
  // change places, as the screen turns or the set comes in another order, the first of them that
  // is still there goes back to where it was. At the very top the reader stays at the top, and sees
  // a file that comes first now.
  let view: Looking | undefined = back ? kept.looking : undefined;
  function mark() {
    // Not once the size has changed: the tiles have moved already.
    if (!list || list.clientWidth !== outerWidth || list.clientHeight !== outerHeight) return;
    const top = list.getBoundingClientRect().top;
    const seen = [];
    for (const [i, key] of drawn.entries()) {
      const box = list.children[i]?.getBoundingClientRect();
      if (!box || box.top - top >= outerHeight) break;
      if (box.bottom > top) seen.push({ key, top: box.top - top, height: box.height });
    }
    view = {
      atTop: list.scrollTop <= 0,
      tiles: seen,
    };
  }
  function goBack() {
    if (list && view?.atTop) {
      list.scrollTop = 0;
      return;
    }
    const first = view?.tiles.find(({ key }) => tiles.slice(0, shown).some((t) => t.key === key));
    if (!list || !first) return;
    const box = list.children[tiles.findIndex((t) => t.key === first.key)]?.getBoundingClientRect();
    if (!box) return;
    const at = box.top - list.getBoundingClientRect().top;
    const by = at - keptTop(first.top, first.height, box.height);
    if (Math.abs(by) >= 1) list.scrollTop = Math.round(list.scrollTop + by);
  }
  // Shows the file looked at last, as far as it isn't, and gives it the keyboard.
  function goToLast() {
    const item = list?.children[tiles.findIndex((t) => t.key === last)];
    if (!list || !item || outerHeight === 0) return;
    last = undefined;
    const [view, box] = [list.getBoundingClientRect(), item.getBoundingClientRect()];
    const [over, under] = [box.top - view.top, box.bottom - view.top - outerHeight];
    const edge = 8;
    if (over < 0) list.scrollTop += over - edge;
    else if (under > 0) list.scrollTop += Math.min(under + edge, over - edge);
    item.querySelector<HTMLElement>('a, button, [data-problem]')?.focus({ preventScroll: true });
  }
  // By this the tiles go where they go.
  const arranged = $derived(`${collection.Opened} ${outerWidth} ${outerHeight}`);
  let lookedAt = '';
  $effect(() => {
    void [tiles, shown, arranged];
    // Once they are drawn: the size, and so the tiles, may first be known as effects run.
    void tick().then(() => {
      if (arranged !== lookedAt) goBack();
      lookedAt = arranged;
      if (last) goToLast();
      look();
    });
  });

  // Where the reader is, at once; what to load, not with each step of a scroll, which would ask for
  // files it only passes.
  let due: ReturnType<typeof setTimeout> | undefined;
  function scrolled() {
    mark();
    due ??= setTimeout(() => {
      due = undefined;
      look();
    }, 100);
  }

  // What has loaded before those ahead of it stays as they take the room: drawn again later, it
  // would load again at once, out of its turn.
  const held = $derived.by(() => {
    if (outerWidth === 0) return [];
    const next = shown + ahead(room, rowHeight + below, grid.across);
    return tiles.filter((t, i) => i >= shown && (i < next || loads.get(t.src).phase === 'loaded'));
  });

  // Each has settleAfter from when it is first wanted.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing shows it
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  $effect(() => {
    const now = held.map((t) => t.src);
    for (const [src, timer] of timers) {
      if (now.includes(src)) continue;
      clearTimeout(timer);
      timers.delete(src);
    }
    for (const src of now)
      if (!timers.has(src))
        timers.set(
          src,
          setTimeout(() => waited.add(src), settleAfter),
        );
  });
  onDestroy(() => {
    kept.places = new Map(places);
    kept.looking = view;
    clearTimeout(due);
    clearTimeout(saying);
    for (const timer of timers.values()) clearTimeout(timer);
  });

  // What is on the screen first, then what is nearest to it, then what has no place yet.
  $effect(() => {
    const placed = tiles
      .slice(0, shown)
      .filter((t) => near.has(t.key))
      .sort((a, b) => (away.get(a.key) ?? 0) - (away.get(b.key) ?? 0));
    const srcs = [...placed, ...held].map((t) => t.src);
    untrack(() => loads.want(srcs));
  });

  const connected = $derived(isConnected(collection.Server));
  function problemOf(t: Item) {
    const { phase, status, broke = false } = loads.get(t.src);
    if (phase !== 'failed') return undefined;
    const failure = failureOf(status, connected, broke);
    return failureText(failure, t.kind, whereOf(collection.Server, machine));
  }

  // Said once for those that fail together, and once when all of them are back.
  let said = $state('');
  let saying: ReturnType<typeof setTimeout> | undefined;
  let told = false;
  const failures = $derived(tiles.filter((t) => loads.get(t.src).phase === 'failed').length);
  // Those that failed and haven't loaded since, by key.
  const missing = new SvelteSet<string>();
  $effect(() => {
    for (const t of tiles) {
      const { phase } = loads.get(t.src);
      if (phase === 'failed') missing.add(t.key);
      else if (phase === 'loaded') missing.delete(t.key);
    }
  });
  const allBack = $derived(!tiles.some((t) => missing.has(t.key)));
  $effect(() => {
    const [count, all] = [failures, allBack];
    clearTimeout(saying);
    saying = setTimeout(() => {
      if (count === 0 && !told) return;
      told = count > 0 || !all;
      said = told ? failedCount(count) : allShown;
    }, 1000);
  });
</script>

<p class="visually-hidden" role="status">{said}</p>

<!-- It scrolls by itself, so the keyboard has to reach it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<ul
  class:column
  tabindex="0"
  aria-label="Files"
  bind:this={list}
  bind:clientWidth={outerWidth}
  bind:clientHeight={outerHeight}
  onscroll={scrolled}
>
  {#each [...tiles.slice(0, shown), ...held] as t, i (t.key)}
    {@const ratio = ratioOf(t) ?? usualRatio}
    <Tile
      kind={t.kind}
      caption={t.caption}
      name={t.name}
      src={loads.address(t.src)}
      href={t.href}
      n={t.n}
      of={tiles.length}
      held={i >= shown}
      width={column ? undefined : Math.max(narrowest, Math.floor(grid.height * ratio))}
      height={rowHeight}
      {ratio}
      grows={!column && t.kind === 'audio' && t.n === tiles.length}
      load={loads.has(t.src)}
      length={details.get(t.src)?.length}
      from={left.get(t.src)}
      problem={problemOf(t)}
      ondetails={(d) => {
        details.set(t.src, d);
        if (d.ratio) kept.sizes.set(t.key, d.ratio);
      }}
      onprogress={() => loads.moved(t.src)}
      onready={() => loads.ready(t.src)}
      onfail={(code) => void loads.fail(t.src, code)}
      onplace={(place) => left.set(t.src, place)}
      onundecodable={() => loads.undecodable(t.src)}
      onretry={() => loads.retry(t.src)}
      onsound={(on) => loads.sound(t.src, on)}
    />
  {/each}
</ul>

<style>
  /* The space for a scrollbar is always there: one that comes as files do would move them all. */
  ul {
    position: relative;
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    align-items: flex-start;
    gap: 20px 16px;
    min-height: 0;
    margin: 0;
    padding: 24px 24px calc(24px + var(--pwa-inset-bottom));
    overflow-y: auto;
    /* The page keeps the reader's place itself, the same in every browser. */
    overflow-anchor: none;
    scrollbar-gutter: stable;
    list-style: none;
  }

  .column {
    flex-flow: column nowrap;
    gap: 18px;
    padding: 16px 16px calc(16px + var(--pwa-inset-bottom));
  }

  ul:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
  }
</style>
