<script lang="ts">
  // The notifications that come while the app is open, over the page: below the header on the right,
  // or across a phone. They take no focus and move nothing on the page. There are none on the pages
  // where a request is answered (see banners.svelte.ts). The live region is always there, so a
  // screen reader hears each one as it comes. The title and text are a sender's: text only.
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { appState } from '#lib/state.svelte.js';
  import Icon from '#lib/ui/Icon.svelte';
  import {
    banners,
    dismiss,
    drawn,
    fit,
    hold,
    isInSight,
    most,
    onPage,
    opened,
  } from './banners.svelte.js';
  import { isSetupRoute } from '#lib/setup/routes.js';
  import { isAppPath, linkHost, wayOut } from './links.js';
  import { sourceLabel } from './payload.js';
  import { opens } from './push.svelte.js';
  import type { NotificationRecord } from '#lib/api/types.js';

  const way = opens();
  const items = $derived(banners.items);
  const isUp = $derived(items.length > 0);

  $effect(() => onPage(page.url.pathname, appState.state));

  // ---- where they are

  let height = $state(0);
  let anchor = $state<HTMLElement>();
  let stack = $state<HTMLElement>();
  let seen = $state(true);
  // A form's primary button is where they would be, at its top from 768px: there they go to the
  // bottom. For an agent's proposal that button is the answer.
  const low = $derived(isSetupRoute(page.route.id));

  // The bars above may push the place down, and the sections or a keyboard end it. With 126px for
  // each, and some of the page left in view.
  function rooms(): number {
    const tabs = document.querySelector('[data-shell] > nav')?.getBoundingClientRect();
    const sight = visualViewport ? visualViewport.offsetTop + visualViewport.height : innerHeight;
    const end = Math.min(tabs?.height ? tabs.top : innerHeight, sight);
    const all = end - (anchor?.getBoundingClientRect().top ?? 0) - 8 - 40;
    return Math.min(most, Math.max(1, Math.floor(all / 126)));
  }

  // Called before a frame is painted. Out of sight, as behind a keyboard, they are not shown, so
  // that the core pushes them.
  function place() {
    if (!stack || items.length === 0) return;
    seen = isInSight(stack.getBoundingClientRect());
    fit(rooms(), seen);
    for (const { n } of items) drawn(n.id);
  }

  // Once the page has them, and as the page changes under them.
  $effect(() => {
    void [items, page.url.pathname, appState.state, height];
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  });
  $effect(() => {
    if (!isUp) return;
    const sight = visualViewport;
    for (const type of ['resize', 'scroll']) sight?.addEventListener(type, place);
    return () => {
      for (const type of ['resize', 'scroll']) sight?.removeEventListener(type, place);
    };
  });

  // ---- while the person is at them

  let hovered = $state(false);
  let focused = $state(false);
  $effect(() => hold(hovered || focused));

  // What had the focus or the pointer may have gone with its banner, without an event.
  $effect(() => {
    if (items.length === 0) hovered = false;
    focused = !!stack?.contains(document.activeElement);
  });

  // Where the focus was before it came here, to give it back.
  let before: HTMLElement | undefined;
  function focusin({ relatedTarget: from }: FocusEvent) {
    focused = true;
    if (!(from instanceof Node && stack?.contains(from))) {
      before = from instanceof HTMLElement ? from : undefined;
    }
  }
  function focusout({ relatedTarget: to }: FocusEvent) {
    focused = to instanceof Node && !!stack?.contains(to);
  }

  async function close(id: string, isKey: boolean) {
    const back = before;
    dismiss(id);
    // The focus would have the next one stay, which someone who closed this with a pointer has
    // not asked for.
    if (!isKey) return;
    await tick();
    const next = stack?.querySelector<HTMLElement>('button') ?? back;
    if (next?.isConnected) next.focus();
    before = back;
  }

  const firstLine = (n: NotificationRecord) =>
    n.body
      ?.split('\n')
      .find((line) => line.trim())
      ?.trim();

  // Where a tap on the pushed one would go; without a link, to all of its text.
  function target(n: NotificationRecord): string {
    if (n.link && isAppPath(n.link)) return n.link;
    return wayOut(n.link, way) ?? `${resolve('/notifications')}?open=${encodeURIComponent(n.id)}`;
  }
</script>

<svelte:window bind:innerHeight={height} onscroll={place} />

<div class="anchor" bind:this={anchor}>
  <div
    class="stack"
    class:low
    class:away={!seen}
    role="status"
    aria-atomic="false"
    bind:this={stack}
    onfocusin={focusin}
    onfocusout={focusout}
    onpointerenter={(e) => (hovered = e.pointerType !== 'touch')}
    onpointerleave={() => (hovered = false)}
  >
    {#each items as { key, n } (key)}
      {@const host = n.link && linkHost(n.link)}
      {@const line = firstLine(n)}
      <div class="banner" data-banner={n.id}>
        <div class="what">
          <p class="title"><bdi>{n.title}</bdi></p>
          {#if line}<p class="line" dir="auto">{line}</p>{/if}
          <p class="from">
            <span class="source">
              {#if n.priority === 'high'}<span class="high">High ·&nbsp;</span>{/if}<bdi>
                {sourceLabel(n)}
              </bdi>{#if host}<span>&nbsp;·&nbsp;</span>{/if}
            </span>
            {#if host}<span class="host"><bdi dir="ltr">{host}</bdi></span>{/if}
          </p>
        </div>
        <!-- eslint-disable svelte/no-navigation-without-resolve -- the app's own path, checked, or another site's address -->
        <a
          class="open"
          href={target(n)}
          target={host && way === 'direct' ? '_blank' : undefined}
          rel={host ? 'noopener noreferrer' : undefined}
          aria-label={`Open ${n.title}`}
          onclick={() => opened(n.id)}
        >
          Open
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
        <button
          type="button"
          aria-label={`Close ${n.title}`}
          onclick={(e) => close(n.id, e.detail === 0)}
        >
          <Icon name="close" size={18} stroke={2} />
        </button>
      </div>
    {/each}
  </div>
</div>

<style>
  /* Takes no room, so nothing on the page moves; as the page scrolls it stays below the header. */
  .anchor {
    flex: none;
    position: sticky;
    top: calc(var(--pwa-band) + 65px);
    z-index: 2;
    height: 0;
  }

  .stack {
    position: absolute;
    top: 8px;
    right: var(--nh-gutter);
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(400px, 100% - 2 * var(--nh-gutter));
  }

  /* No sections there: a form has the whole screen. */
  @media (min-width: 768px) {
    .stack.low {
      position: fixed;
      top: auto;
      right: calc(var(--nh-gutter) + env(safe-area-inset-right, 0px));
      bottom: calc(8px + var(--pwa-inset-bottom));
    }
  }

  .stack.away {
    visibility: hidden;
  }

  .banner {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 10px 6px 10px 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-l);
    background: var(--nh-raised);
    box-shadow: 0 8px 24px oklch(0 0 0 / 0.28);
    color: var(--nh-body);
    font-size: 14px;
    line-height: 1.4;
  }

  @media (prefers-reduced-motion: no-preference) {
    .banner {
      animation: come 180ms ease-out;
    }
  }

  @keyframes come {
    from {
      opacity: 0;
      translate: 0 -6px;
    }
  }

  .what {
    flex: 1;
    min-width: 0;
    margin-right: 6px;
  }

  p {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .title {
    color: var(--nh-text);
    font-weight: 600;
  }

  /* The host says where Open leads: it gets a line of its own when both don't fit in one, and what
     is still too long loses its start, not the domain at its end. */
  .from {
    display: flex;
    flex-wrap: wrap;
    color: var(--nh-muted);
    font-size: 13px;
  }

  .source {
    display: flex;
    min-width: 0;
    max-width: 100%;
  }

  .source > span {
    flex: none;
  }

  .source bdi,
  .host {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .host {
    max-width: 100%;
    direction: rtl;
  }

  .high {
    color: var(--pwa-failed);
    font-weight: 600;
  }

  .open,
  button {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    border: 0;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }

  .open {
    padding: 0 14px;
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  button {
    padding: 0;
    background: none;
    color: var(--nh-muted);
  }

  button:hover {
    color: var(--nh-text);
  }

  .open:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--nh-text);
    outline-offset: 2px;
  }

  /* On a phone on its side: low, as there is little of the page to see. */
  @media (max-height: 499px) {
    .title {
      display: block;
      white-space: nowrap;
    }

    /* The source is what gets shorter, down to the start of it. */
    .from {
      flex-wrap: nowrap;
    }

    .host {
      flex: none;
      max-width: calc(100% - 72px);
    }

    .line {
      display: none;
    }
  }

  @media (max-width: 599px) {
    .stack {
      right: 12px;
      width: calc(100% - 24px);
    }
  }
</style>
