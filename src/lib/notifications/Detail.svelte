<script lang="ts">
  // One notification in full, with the ways to open its link. In the app installed on iOS an
  // external link leaves only through Safari's own scheme, in the app's own window, so there it is
  // a link to that with no target. Share and Copy link are for another browser, and for when Safari
  // doesn't open. The title and text are a sender's: text only.
  import { tick } from 'svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import MuteMenu from './MuteMenu.svelte';
  import { isAppPath, linkHost, wayOut, withoutGo } from './links.js';
  import { whenLabel, type Shown } from './model.js';
  import { leftOut } from './mutes.js';
  import { sourceLabel } from './payload.js';
  import { failureText, pushSettings, pushWanted } from './push.svelte.js';
  import type { Flags } from './stored.js';

  let {
    n,
    opens,
    missing = '',
  }: {
    n: Shown;
    opens: Flags['opens'];
    /** Said below the text of a push that was cut short: where the rest is. */
    missing?: string;
  } = $props();

  const when = $derived(whenLabel(n.created, new Date()));
  const host = $derived(n.link ? linkHost(n.link) : undefined);
  const out = $derived(wayOut(n.link, opens));

  const mark = $derived(pushWanted() ? leftOut(pushSettings(), n) : '');
  let failure = $state<unknown>();
  const unsaved = $derived(failureText(failure));

  let said = $state<'' | 'copied' | 'not-copied' | 'not-shared'>('');
  let written = $state<HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));

  async function copy(link: string) {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(link);
      said = 'copied';
      timer = setTimeout(() => (said = ''), 2000);
    } catch {
      // No clipboard here: the link is shown selected, for the person to copy.
      said = 'not-copied';
      await tick();
      if (written) getSelection()?.selectAllChildren(written);
    }
  }

  async function share(url: string) {
    said = '';
    try {
      await navigator.share({ url });
    } catch (error) {
      // Closing the share sheet is no failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) said = 'not-shared';
    }
  }
</script>

<article class="detail" data-notification-detail={n.id}>
  <h1><bdi>{n.title}</bdi></h1>
  <div class="who">
    <p class="from">
      <bdi>{sourceLabel(n)}</bdi>{#if n.from}&nbsp;· from <bdi>
          {n.from}
        </bdi>{/if}{#if n.priority === 'high'}<span class="high">
          &nbsp;· High
        </span>{/if}{#if when}&nbsp;· <time datetime={n.created}>
          {when}
        </time>{/if}{#if mark}&nbsp;· {mark}{/if}
    </p>
    <MuteMenu {n} bind:error={failure} />
  </div>
  {#if unsaved}<p class="unsaved" role="alert">{unsaved}</p>{/if}
  {#if n.body}<p class="body" dir="auto">{n.body}</p>{/if}
  {#if missing}<p class="missing">{missing}</p>{/if}

  {#if n.link && host}
    {@const link = n.link}
    <div class="link">
      <p class="host">{host}</p>
      <div class="actions">
        <!-- eslint-disable svelte/no-navigation-without-resolve -- another site's address -->
        {#if opens === 'safari'}
          <a class="open" href={out}><Icon name="external" size={18} stroke={2} />Open in Safari</a>
        {:else}
          <a class="open" href={out} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={18} stroke={2} />Open link
          </a>
        {/if}
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
        {#if 'share' in navigator}
          <button type="button" onclick={() => share(link)}>
            <Icon name="share" size={18} />Share
          </button>
        {/if}
        <button type="button" onclick={() => copy(link)}>
          <Icon name={said === 'copied' ? 'check' : 'copy'} size={18} />
          <span aria-live="polite">{said === 'copied' ? 'Copied' : 'Copy link'}</span>
        </button>
      </div>
      <div role="status" class="said">
        {#if said === 'not-copied'}
          <p>Couldn't copy it. The link is selected:</p>
          <p class="written" bind:this={written}>{link}</p>
        {:else if said === 'not-shared'}
          <p>Couldn't share it. Copy the link instead.</p>
        {/if}
      </div>
    </div>
  {:else if n.link && isAppPath(n.link)}
    <div class="actions">
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a path on the page's own origin, checked -->
      <a class="open" href={withoutGo(n.link)}>
        {n.approval ? 'Open the request' : 'Open in Nearhost'}
      </a>
    </div>
  {/if}
</article>

<style>
  .detail {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }

  h1 {
    margin: 0;
  }

  p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .from,
  .missing {
    color: var(--nh-muted);
    font-size: 14px;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* The menu opens to the left of its button, which therefore stands at the right. */
  .who .from {
    flex: 1;
    min-width: 0;
  }

  .unsaved {
    color: var(--pwa-failed);
    font-size: 14px;
  }

  .high {
    color: var(--pwa-failed);
    font-weight: 600;
  }

  /* As the sender wrote it, line breaks and all. */
  .body {
    font-size: 16px;
    line-height: 1.55;
    white-space: pre-wrap;
  }

  .link {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 6px;
    padding: 16px 18px;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  .host,
  .written {
    color: var(--nh-text);
    font-family: var(--nh-font-mono);
    font-size: 14px;
  }

  /* Always there, for a screen reader to hear; empty, it takes no room. */
  .said:empty {
    margin-top: -12px;
  }

  .written {
    margin-top: 6px;
    user-select: all;
    -webkit-user-select: all;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .open,
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 16px;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
  }

  .open {
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  button {
    border: 1px solid var(--nh-line);
    background: none;
    color: var(--nh-text);
  }

  button:hover {
    background: var(--nh-raised);
  }

  .open:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  @media (max-width: 599px) {
    .link {
      padding: 14px;
    }

    /* The way out is the whole width, under a thumb. */
    .link .open {
      flex: 1 0 100%;
    }

    .link button {
      flex: 1;
      padding: 0 10px;
    }
  }
</style>
