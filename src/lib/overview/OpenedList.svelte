<script lang="ts">
  // What the core opened for the person, on the overview, when the core opens nothing in a browser
  // of its own (a networked core): each tree's newest document and each collection of media (the
  // newest five of both), with a link to see it here, and every passthrough, with a link to open it
  // in the browser. A passthrough has no other list, so none is held back.
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import { appState } from '#lib/state.svelte.js';
  import { openedLabel } from '#lib/documents/model.js';
  import { dismissedAt, dismissOpened } from '#lib/settings.js';
  import { dismissals } from '#lib/dismissals.svelte.js';
  import { openedEntries } from './opened.js';

  const limit = 5;

  const machine = $derived(appState.session?.machine || 'this machine');
  const entries = $derived.by(() => {
    void dismissals.version;
    if (appState.session?.opensLinks !== false) return [];
    return openedEntries(appState.state, machine, dismissedAt);
  });
  const files = $derived(entries.filter((e) => e.kind !== 'passthrough'));
  // Every passthrough, and the newest files up to the limit, newest first.
  const shown = $derived.by(() => {
    const keep = new Set(files.slice(0, limit).map((e) => e.key));
    return entries.filter((e) => e.kind === 'passthrough' || keep.has(e.key));
  });

  let section = $state<HTMLElement>();
  // Set when the last row is dismissed: the heading stays, so focus has somewhere to land.
  let cleared = $state(false);
  $effect(() => {
    if (entries.length > 0) cleared = false;
  });

  // Dismisses a row and moves focus to the next row's link, or the previous row's when it was the
  // last, or the heading when none is left.
  async function dismiss(entry: (typeof shown)[number]) {
    const at = shown.findIndex((e) => e.key === entry.key);
    const neighbour = shown[at + 1] ?? shown[at - 1];
    if (!neighbour) cleared = true;
    dismissOpened(entry.key, entry.opened);
    await tick();
    const link = neighbour
      ? [...(section?.querySelectorAll<HTMLElement>('li') ?? [])]
          .find((li) => li.dataset.key === neighbour.key)
          ?.querySelector<HTMLElement>('a.open')
      : undefined;
    (link ?? section?.querySelector<HTMLElement>('h2'))?.focus();
  }
</script>

{#if entries.length > 0 || cleared}
  <section class="opened" aria-labelledby="opened-heading" bind:this={section}>
    <h2 id="opened-heading" tabindex="-1">Opened</h2>
    {#if entries.length === 0}
      <p class="none">Nothing left to show.</p>
    {/if}
    <ul>
      {#each shown as entry (entry.key)}
        <li data-key={entry.key}>
          <span class="what">
            <span class="title"><bdi>{entry.title}</bdi></span>
            <span class="detail">
              {#each [entry.requester, entry.where, openedLabel(entry.opened)].filter(Boolean) as part, i (i)}{i
                  ? ' · '
                  : ''}<bdi>{part}</bdi>{/each}
            </span>
          </span>
          <!-- eslint-disable svelte/no-navigation-without-resolve -- href is the app's own path, or a passthrough's network address -->
          {#if entry.kind === 'passthrough'}
            <a
              class="open"
              href={entry.href}
              target="_blank"
              rel="noopener"
              aria-label={`Open ${entry.title} in browser`}
            >
              Open in browser
            </a>
          {:else}
            <a class="open" href={entry.href} aria-label={`Open ${entry.title}`}>Open</a>
          {/if}
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
          <button
            type="button"
            aria-label={`Dismiss ${entry.title}`}
            onclick={() => dismiss(entry)}
          >
            Dismiss
          </button>
        </li>
      {/each}
    </ul>
    {#if files.length > limit}
      <a class="all" href={resolve('/files')}>All files</a>
    {/if}
  </section>
{/if}

<style>
  .opened {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h2 {
    margin: 0;
    font-size: 18px;
  }

  h2:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .none {
    margin: 0;
    color: var(--nh-muted);
  }

  ul {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 12px 12px 18px;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    border: 1px solid var(--nh-line);
  }

  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .title {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .detail {
    color: var(--nh-muted);
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  .open,
  button,
  .all {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    padding: 0 16px;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
  }

  .open {
    flex: none;
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  button {
    flex: none;
    border: 0;
    background: none;
    color: var(--nh-muted);
    cursor: pointer;
  }

  .all {
    align-self: flex-start;
    color: var(--nh-text);
  }

  .open:focus-visible,
  button:focus-visible,
  .all:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  @media (max-width: 599px) {
    li {
      flex-wrap: wrap;
      padding: 12px 14px;
    }

    .what {
      flex-basis: 100%;
    }
  }
</style>
