<script lang="ts">
  // A collection's files on one page: rows of one height, or one column on a phone. They may be
  // large and come over SSH, so few load at once, and only those within a screen of what is in
  // view. A file is shown once its shape is known, or it has had its time, and keeps that place.
  import { onDestroy, tick, untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { whereOf } from '#lib/documents/model.js';
  import { isConnected, whenBack } from '#lib/files/back.svelte.js';
  import { agentText, collectionHref, mediaSrc, type Collection } from '#lib/files/model.js';
  import {
    ahead,
    gridOf,
    nextLoads,
    settleAfter,
    settledCount,
    tileRatio,
    usualRatio,
  } from './layout.js';
  import { failureOf, failureText } from './problems.js';
  import Tile, { type Details } from './Tile.svelte';

  let { collection, machine }: { collection: Collection; machine: string } = $props();

  // The core allows a device only so many streams at once. A sound that plays is one of them.
  const most = 4;
  // How long the core may take to say what is wrong with a file.
  const answerWait = 15_000;
  // The narrowest tile of a row: a tall picture's words need this much.
  const narrowest = 180;
  // The words below a tile and the space to the next, about.
  const below = 65;

  const tiles = $derived.by(() => {
    // A file keeps its place by its path when the set is shown again, in another order or not. The
    // core lists a path once; were it twice, each would still be a tile.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- used here only
    const times = new Map<string, number>();
    return collection.Files.map((file, i) => {
      const time = (times.get(file.Path) ?? 0) + 1;
      times.set(file.Path, time);
      return {
        key: `${time}:${file.Path}`,
        n: i + 1,
        kind: file.Kind,
        caption: agentText(file.Caption),
        name: agentText(file.Name),
        // Another address each time the set is shown, so all that is known by it starts afresh.
        src: mediaSrc(collection, i + 1),
        href: collectionHref(collection.ID, i + 1),
      };
    });
  });
  type Item = (typeof tiles)[number];

  // The ratios of the tiles that have a place, by key: once there, it's theirs for good.
  const places = new SvelteMap<string, number>();
  // Those within a screen of what is in view, by key.
  const near = new SvelteSet<string>();
  // By address: what loads now, what has, what is being asked about, and what failed, with the
  // status the core then gave.
  let loading = $state.raw<string[]>([]);
  const loaded = new SvelteSet<string>();
  const asking = new SvelteSet<string>();
  const failed = new SvelteMap<string, number | undefined>();
  const details = new SvelteMap<string, Details>();
  const waited = new SvelteSet<string>();
  let sounding = $state<string>();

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
            failed: failed.has(t.src) || asking.has(t.src),
            waited: waited.has(t.src) ? settleAfter : 0,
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
  function look() {
    if (!list || outerHeight === 0) return;
    const top = list.getBoundingClientRect().top;
    let end = 0;
    for (const [i, t] of tiles.slice(0, shown).entries()) {
      const box = list.children[i]?.getBoundingClientRect();
      if (!box) return;
      const [from, to] = [box.top - top, box.bottom - top];
      away.set(t.key, Math.max(0, from - outerHeight, -to));
      if (from < 2 * outerHeight && to > -outerHeight) near.add(t.key);
      else near.delete(t.key);
      end = Math.max(end, to);
    }
    room = 2 * outerHeight - end;
  }
  $effect(() => {
    void [tiles, shown, outerWidth, outerHeight];
    // Once they are drawn: the size, and so the tiles, may first be known as effects run.
    void tick().then(look);
  });
  // Not with each step of a scroll, which would ask for files it only passes.
  let due: ReturnType<typeof setTimeout> | undefined;
  function scrolled() {
    due ??= setTimeout(() => {
      due = undefined;
      look();
    }, 100);
  }

  const held = $derived(
    outerWidth === 0 ? [] : tiles.slice(shown, shown + ahead(room, rowHeight + below, grid.across)),
  );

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
    clearTimeout(due);
    for (const timer of timers.values()) clearTimeout(timer);
  });

  // What is on the screen first, then what is nearest to it, then what has no place yet. A file
  // that isn't wanted any more, as it was scrolled past, gives up its request.
  $effect(() => {
    const wanted = (t: Item) =>
      asking.has(t.src) || (near.has(t.key) && !loaded.has(t.src) && !failed.has(t.src));
    const placed = tiles
      .slice(0, shown)
      .filter(wanted)
      .sort((a, b) => (away.get(a.key) ?? 0) - (away.get(b.key) ?? 0));
    const next = nextLoads(
      untrack(() => loading),
      [...placed, ...held.filter((t) => !loaded.has(t.src))].map((t) => t.src),
      sounding ? most - 1 : most,
    );
    loading = next;
  });

  function ready(src: string) {
    // Not for one that has just given up its request.
    if (loading.includes(src) || sounding === src) loaded.add(src);
  }

  // The browser doesn't say what is wrong, so the core is asked, in the failed request's place.
  async function ask(src: string) {
    if (asking.has(src) || failed.has(src)) return;
    asking.add(src);
    loaded.delete(src);
    let status: number | undefined;
    try {
      const signal = AbortSignal.timeout(answerWait);
      status = (await fetch(src, { method: 'HEAD', cache: 'no-store', signal })).status;
    } catch {
      // No answer: the core or the network is away.
    }
    asking.delete(src);
    failed.set(src, status);
  }

  whenBack(
    () => collection.Server,
    () => failed.clear(),
  );

  const connected = $derived(isConnected(collection.Server));
  function problemOf(t: Item) {
    if (!failed.has(t.src)) return undefined;
    return failureText(
      failureOf(failed.get(t.src), connected),
      t.kind,
      whereOf(collection.Server, machine),
    );
  }
</script>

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
      src={t.src}
      href={t.href}
      n={t.n}
      of={tiles.length}
      held={i >= shown}
      width={column ? undefined : Math.max(narrowest, Math.floor(grid.height * ratio))}
      height={rowHeight}
      {ratio}
      grows={!column && t.kind === 'audio' && t.n === tiles.length}
      load={loaded.has(t.src) || (loading.includes(t.src) && !asking.has(t.src))}
      length={details.get(t.src)?.length}
      problem={problemOf(t)}
      ondetails={(d) => details.set(t.src, d)}
      onready={() => ready(t.src)}
      onfail={() => void ask(t.src)}
      onundecodable={() => failed.set(t.src, 200)}
      onretry={() => failed.delete(t.src)}
      onsound={(on) => {
        if (on) sounding = t.src;
        else if (sounding === t.src) sounding = undefined;
      }}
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
