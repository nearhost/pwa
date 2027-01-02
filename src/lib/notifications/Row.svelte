<script lang="ts">
  // One notification in the list: whether it is unread, its title, the first of its text, when it
  // came and who sent it. A tap opens its detail; its menu, beside the link, mutes who sent it.
  // The title and text are a sender's: text only.
  import { resolve } from '$app/paths';
  import MuteMenu from './MuteMenu.svelte';
  import { openQuery } from './links.js';
  import { ageLabel, type Shown } from './model.js';
  import { leftOut } from './mutes.js';
  import { sourceLabel } from './payload.js';
  import { failureText, pushSettings, pushWanted } from './push.svelte.js';

  let { n, now }: { n: Shown; now: Date } = $props();

  const age = $derived(ageLabel(n.created, now));
  const mark = $derived(pushWanted() ? leftOut(pushSettings(), n) : '');
  let failure = $state<unknown>();
  const error = $derived(failureText(failure));
</script>

<li data-notification={n.id}>
  <!-- eslint-disable svelte/no-navigation-without-resolve -- resolve's path with a query -->
  <a href={`${resolve('/notifications')}${openQuery(n)}`} class:unread={n.read === false}>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
    <span class="mark">
      {#if n.read === false}<span class="dot" data-unread></span><span class="visually-hidden">
          Unread.
        </span>{/if}
    </span>
    <span class="what">
      <span class="top">
        <bdi class="title">{n.title}</bdi>
        {#if age}<time datetime={n.created}>{age}</time>{/if}
      </span>
      {#if n.body}<span class="body" dir="auto">{n.body}</span>{/if}
      <span class="from">
        <bdi>{sourceLabel(n)}</bdi>{#if n.from}&nbsp;· from <bdi>
            {n.from}
          </bdi>{/if}{#if n.priority === 'high'}<span class="high">
            &nbsp;· High
          </span>{/if}{#if mark}&nbsp;· {mark}{/if}
      </span>
    </span>
  </a>
  <MuteMenu {n} bind:error={failure} />
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</li>

<style>
  /* The link takes the row, less what may stand beside it. */
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
  }

  .error {
    flex: 1 0 100%;
    margin: 0;
    padding: 0 14px 12px 30px;
    color: var(--pwa-failed);
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  a {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 10px;
    min-height: 56px;
    padding: 12px 14px 12px 10px;
    border-radius: var(--nh-radius-m);
    color: var(--nh-body);
    text-decoration: none;
    transition: background-color 150ms ease-out;
  }

  a:hover {
    background: var(--nh-raised);
  }

  a:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .mark {
    flex: none;
    display: flex;
    width: 10px;
    height: 1.5em;
    align-items: center;
    justify-content: center;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--nh-accent);
  }

  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .top {
    display: flex;
    align-items: baseline;
    gap: 12px;
  }

  .title {
    flex: 1;
    min-width: 0;
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    color: var(--nh-text);
    overflow-wrap: anywhere;
  }

  .unread .title {
    font-weight: 600;
  }

  time {
    flex: none;
    color: var(--nh-muted);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  /* The start of the text: the detail has all of it. */
  .body {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  .from {
    color: var(--nh-muted);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .high {
    color: var(--pwa-failed);
    font-weight: 600;
  }
</style>
