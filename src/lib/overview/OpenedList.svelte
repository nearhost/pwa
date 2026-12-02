<script lang="ts">
  // What the core opened for the person, on the overview, when the core opens nothing in a browser
  // of its own (a networked core): each tree's newest document (the newest five), with a link to
  // read it here, and every passthrough, with a link to open it in the browser. A passthrough has
  // no other list, so none is held back.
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
  const documents = $derived(entries.filter((e) => e.kind === 'document'));
  // Every passthrough, and the newest documents up to the limit, newest first.
  const shown = $derived.by(() => {
    const keep = new Set(documents.slice(0, limit).map((e) => e.key));
    return entries.filter((e) => e.kind === 'passthrough' || keep.has(e.key));
  });
</script>

{#if entries.length > 0}
  <section class="opened" aria-labelledby="opened-heading">
    <h2 id="opened-heading">Opened</h2>
    <ul>
      {#each shown as entry (entry.key)}
        <li>
          <span class="what">
            <span class="title">{entry.title}</span>
            <span class="detail">
              {[entry.requester, entry.where, openedLabel(entry.opened)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <!-- eslint-disable svelte/no-navigation-without-resolve -- href is the app's own reader path, or a passthrough's network address -->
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
            onclick={() => dismissOpened(entry.key, entry.opened)}
          >
            Dismiss
          </button>
        </li>
      {/each}
    </ul>
    {#if documents.length > limit}
      <a class="all" href={resolve('/documents')}>All documents</a>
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
