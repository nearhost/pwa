<script lang="ts">
  // One file of a collection, at /files/m/<id>/<n>, with n counting from 1. Moving to another
  // replaces the address, so Back leads to the collection from any of them.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import { appState } from '#lib/state.svelte.js';
  import Icon from '#lib/ui/Icon.svelte';
  import { whereOf } from '#lib/documents/model.js';
  import { isConnected } from '#lib/files/back.svelte.js';
  import { collectionHref, findCollection, nameOf } from '#lib/files/model.js';
  import Bar from '#lib/media/Bar.svelte';
  import { isPlain, itemAt, itemsOf } from '#lib/media/items.js';
  import { keptOf } from '#lib/media/kept.js';
  import Missing from '#lib/media/Missing.svelte';
  import Served from '#lib/media/Served.svelte';
  import ShareButton from '#lib/media/ShareButton.svelte';
  import Viewer from '#lib/media/Viewer.svelte';

  const machine = $derived(appState.session?.machine || 'this machine');
  const id = $derived(page.params.id ?? '');
  const n = $derived(page.params.n ?? '');
  const found = $derived(findCollection(appState.state, id));
  const items = $derived(found ? itemsOf(found) : []);

  // The file the address named as it was opened. When the set is shown again in another order, it
  // is the one that stays in view, and the address goes after it.
  let following = $state.raw<{ id: string; n: string; key: string }>();
  const item = $derived(
    following?.id === id && following.n === n
      ? items.find((t) => t.key === following!.key)
      : itemAt(items, n),
  );
  $effect(() => {
    if (!item) return;
    if (following?.id !== id || following.n !== n) following = { id, n, key: item.key };
    else if (String(item.n) !== n) go(item.n);
  });

  let width = $state(0);
  let height = $state(0);
  const phone = $derived(width < 600);
  // A phone on its side.
  const short = $derived(height < 500);

  // Turning the phone takes the header or the strip away. What had the keyboard may go with it, and
  // the file has it then.
  // Kept as it comes, since a browser may have taken it from a hidden element before the page knows.
  let focused: Element | undefined;
  $effect(() => {
    void short;
    const now = document.activeElement;
    if (now && now !== document.body && now.getClientRects().length > 0) return;
    if (!focused || focused.getClientRects().length > 0) return;
    const find = (what: string) => document.querySelector<HTMLElement>(what);
    (find('[data-stage]') ?? find('[data-back]'))?.focus({ preventScroll: true });
  });

  // Keeps what has the keyboard, such as the button that was pressed, and what the entry in the
  // history says.
  function go(to: number) {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the app's own path, escaped
    return goto(collectionHref(id, to), {
      replaceState: true,
      reset: false,
      state: page.state,
      persistState: true,
    });
  }
  // Where it is on its way to: keys may come faster than pages.
  let heading: number | undefined;
  function move(by: 1 | -1) {
    if (item) void open((heading ?? item.n) + by);
  }
  async function open(to: number) {
    if (closing || to < 1 || to > items.length) return;
    heading = to;
    // Another may overtake it.
    await go(to).catch(() => {});
    if (heading === to) heading = undefined;
  }

  // On its way to the collection: another Escape would go back once more, past it.
  let closing = false;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  function closed() {
    clearTimeout(giveUp);
    closing = false;
  }
  afterNavigate(closed);
  function close() {
    if (closing) return;
    closing = true;
    if (page.state.fromCollection) {
      // Nothing tells when going back does nothing.
      giveUp = setTimeout(closed, 1000);
      return history.back();
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the app's own path, escaped
    goto(collectionHref(id), { replaceState: true }).catch(closed);
  }
  function back(e: MouseEvent) {
    if (!found || !isPlain(e)) return;
    e.preventDefault();
    close();
  }

  // The collection's page opens at the file looked at last, when that is where the reader goes.
  $effect(() => {
    if (item) keptOf(id).last = item.key;
  });
  beforeNavigate(({ to }) => {
    if (to?.params?.id !== id || !to.route.id?.startsWith('/files/m/[id]'))
      keptOf(id).last = undefined;
  });

  function pressed(e: KeyboardEvent) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!found || document.fullscreenElement) return;
    if (e.key === 'Escape') return close();
    const by = ({ ArrowLeft: -1, ArrowRight: 1 } as const)[e.key];
    // In a player they seek.
    if (!by || (e.target as Element).closest?.('video, input, [data-player]')) return;
    e.preventDefault();
    move(by);
  }

  // Why the file in view wasn't shared, until another is.
  let unshared = $state('');
  const src = $derived(item?.src);
  $effect(() => {
    void src;
    return () => (unshared = '');
  });
</script>

<svelte:window
  bind:innerWidth={width}
  bind:innerHeight={height}
  onkeydown={pressed}
  onfocusin={(e) => (focused = e.target as Element)}
/>

{#snippet count(n: number)}<span class="count">{n} of {items.length}</span>{/snippet}
{#snippet mover(by: 1 | -1, ends: boolean)}
  <button
    type="button"
    aria-label={by === 1 ? 'Next file' : 'Previous file'}
    aria-disabled={ends}
    onclick={() => move(by)}
  >
    <Icon name={by === 1 ? 'forward' : 'back'} size={20} stroke={2} />
  </button>
{/snippet}

<Bar
  href={found ? collectionHref(id) : resolve('/files')}
  back={found ? `Back to ${nameOf(found)}` : 'Back to files'}
  onback={back}
  low={short}
  title={item?.called ?? (found ? nameOf(found) : 'Files')}
>
  {#snippet sub()}
    {#if item?.caption}<span class="name"><bdi>{item.name}</bdi></span>{/if}
  {/snippet}
  {#if found && item}
    {#if short}
      <!-- There is no room for the strip, nor for buttons beside the file. -->
      <div class="moves">
        {@render mover(-1, item.n === 1)}
        {@render count(item.n)}
        {@render mover(1, item.n === items.length)}
      </div>
    {:else if !phone}{@render count(item.n)}{/if}
    {#key item.src}
      <ShareButton
        file={found.Files[item.n - 1]}
        src={item.src}
        server={whereOf(found.Server, machine)}
        connected={isConnected(found.Server)}
        onsay={(why) => (unshared = why)}
      />
    {/key}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the core's address for the file, not an app route -->
    <a class="open" href={item.src} target="_blank" rel="noopener" aria-label="Open in browser">
      <Icon name="external" size={20} stroke={2} />
    </a>
  {/if}
</Bar>
<div class="unshared" role="status">
  {#if unshared}<p>{unshared}</p>{/if}
</div>
<Served {id} {found} {machine} says={short}>
  {#snippet children(collection)}
    {#if item}
      <Viewer
        {collection}
        {items}
        at={item.n - 1}
        {machine}
        {phone}
        {short}
        onmove={move}
        onopen={open}
      />
    {:else}
      <Missing
        says="This file isn’t in the collection"
        href={collectionHref(id)}
        link="Go to the collection"
      />
    {/if}
  {/snippet}
</Served>

<style>
  .name {
    color: var(--nh-muted);
    font-family: var(--nh-font-mono);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    flex: none;
    padding: 0 8px;
    color: var(--nh-muted);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
  }

  .moves {
    flex: none;
    display: flex;
    align-items: center;
  }

  .moves .count {
    padding: 0 2px;
  }

  /* So narrow as well as low, the title needs the room more. */
  @media (max-width: 399px) {
    .moves .count {
      display: none;
    }
  }

  .moves button,
  .open {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    border-radius: var(--nh-radius-m);
    color: var(--nh-text);
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  .moves button[aria-disabled='true'] {
    color: var(--nh-faint);
    opacity: 0.5;
    cursor: default;
  }

  .moves button:not([aria-disabled='true']):hover,
  .open:hover {
    background: var(--nh-raised);
  }

  .moves button:not([aria-disabled='true']):active,
  .open:active {
    transform: scale(0.96);
  }

  .moves button:focus-visible,
  .open:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .unshared {
    flex: none;
  }

  .unshared p {
    margin: 0;
    padding: 12px 16px;
    border-bottom: 1px solid var(--nh-line);
    background: var(--nh-surface);
    color: var(--nh-body);
    font-size: 14px;
    line-height: 1.45;
  }
</style>
