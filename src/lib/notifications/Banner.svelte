<script lang="ts">
  // The notifications that come while the app is open, over the page: below the header on the right,
  // or across a phone. They take no focus and move nothing on the page. Where they would lie on a
  // request's answers they go to the bottom instead, above the sections; there is one at a time on
  // the pages with answers, so that one of the two places is always clear. The live region is always
  // there, so a screen reader hears each one as it comes. The title and text are a sender's: text
  // only.
  import { tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { appState } from '#lib/state.svelte.js';
  import Icon from '#lib/ui/Icon.svelte';
  import { banners, dismiss, drawn, dropOnScreen, hold, most, opened } from './banners.svelte.js';
  import { isAppPath, linkHost, wayOut } from './links.js';
  import { sourceLabel } from './payload.js';
  import { opens } from './push.svelte.js';
  import type { NotificationRecord } from '#lib/api/types.js';

  const way = opens();
  const answersHere = $derived(
    page.route.id === '/approve/[id]' || page.route.id === '/change/[name]',
  );
  // The header, the sections and the installed app's insets take up to 261px, and each banner 126.
  let height = $state(0);
  const room = $derived(
    answersHere ? 1 : Math.min(most, Math.max(1, Math.floor((height - 261) / 126))),
  );
  const items = $derived(banners.items.slice(0, room));

  $effect(() => dropOnScreen(page.url.pathname, appState.state));

  // After the page has them.
  $effect(() => {
    for (const { n } of items) untrack(() => drawn(n.id));
  });

  // ---- where they are

  let stack = $state<HTMLElement>();
  let low = $state(false);

  function covers(): boolean {
    if (!stack) return false;
    const own = stack.getBoundingClientRect();
    const answers = document.querySelectorAll('[data-answers], [data-setup-header] button');
    return [...answers].some((answer) => {
      const its = answer.getBoundingClientRect();
      return (
        its.height > 0 &&
        its.top < own.bottom + 8 &&
        its.bottom > own.top - 8 &&
        its.left < own.right &&
        its.right > own.left
      );
    });
  }

  async function place() {
    if (!covers()) return;
    low = !low;
    await tick();
    // No better there.
    if (covers()) low = !low;
  }

  // Before the next frame, so that nobody sees it move.
  $effect(() => {
    if (items.length === 0) {
      low = false;
      return;
    }
    void [page.url.pathname, appState.state, height];
    const frame = requestAnimationFrame(() => void place());
    return () => cancelAnimationFrame(frame);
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

  async function close(id: string, button: HTMLElement) {
    // Safari doesn't focus a button it clicks: then there is nothing to give back.
    const had = document.activeElement === button;
    const back = before;
    dismiss(id);
    await tick();
    if (!had) return;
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

<svelte:window bind:innerHeight={height} onscroll={() => items.length > 0 && void place()} />

<div class="anchor">
  <div
    class="stack"
    class:low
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
            {#if n.priority === 'high'}<span class="high">High ·&nbsp;</span>{/if}<bdi>
              {sourceLabel(n)}
            </bdi>{#if host}&nbsp;· {host}{/if}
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
          onclick={(e) => close(n.id, e.currentTarget)}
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

  /* Above the sections: 54px and the bottom inset. */
  .stack.low {
    position: fixed;
    top: auto;
    right: calc(var(--nh-gutter) + env(safe-area-inset-right, 0px));
    bottom: calc(62px + var(--pwa-inset-bottom));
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

  .title,
  .from {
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

  .from {
    color: var(--nh-muted);
    font-size: 13px;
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

  /* On a phone on its side: low enough that a request's answers fit between the two places. */
  @media (max-height: 499px) {
    .title,
    .from {
      display: block;
      white-space: nowrap;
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

    .stack.low {
      right: calc(12px + env(safe-area-inset-right, 0px));
      width: calc(100% - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px));
    }
  }
</style>
