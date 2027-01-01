<script lang="ts">
  // Something was opened for the person while the app is in front, on a networked core that opens
  // nothing in a browser of its own: a slim bar below the header says what, with Open to see it
  // here (Open in browser for a passthrough) and Not now to hide the bar (its row stays in the
  // overview's Opened list). What it shows follows the state: if the entry goes, is dismissed or
  // changes its address, the bar follows. Only arrivals raise it: the first state the app sees is
  // recorded quietly. The live region is always there, so a screen reader announces the bar when it
  // comes.
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import { appState } from '#lib/state.svelte.js';
  import { answered } from '#lib/approvals/answered.svelte.js';
  import { isQuietPage } from '#lib/notifications/quiet-pages.js';
  import { readerTarget, time } from '#lib/documents/model.js';
  import { collections } from '#lib/files/model.js';
  import { dismissedAt, pruneDismissals } from '#lib/settings.js';
  import { dismissals } from '#lib/dismissals.svelte.js';
  import { Arrivals } from '#lib/overview/arrivals.js';
  import { openedEntries, type OpenedEntry } from '#lib/overview/opened.js';

  const arrivals = new Arrivals();
  let arrival = $state<OpenedEntry>();

  const machine = $derived(appState.session?.machine || 'this machine');
  const opensLinks = $derived(appState.session?.opensLinks);

  // Dismissals of trees, collections and passthroughs the core no longer has are forgotten, once,
  // when the first state with any arrives: never on an unloaded or empty state, and with every id
  // in it (a dismissed entry is hidden but still in the state).
  let pruned = false;
  $effect(() => {
    const state = appState.state;
    if (!state || pruned) return;
    const keys = new Set([
      ...(state.documents ?? []).map((t) => t.ID),
      ...collections(state).map((c) => c.ID),
      ...(state.passthroughs ?? []).map((p) => p.ID),
    ]);
    if (keys.size === 0) return;
    pruned = true;
    pruneDismissals(keys);
  });

  // Where focus was before the bar took it, so Not now and Open can give it back. If the bar never
  // took focus, there is nothing to give back and focus stays where it is.
  let before: HTMLElement | undefined;
  function took(event: FocusEvent) {
    const from = event.relatedTarget;
    if (!(from instanceof Node && (event.currentTarget as HTMLElement).contains(from))) {
      before = from instanceof HTMLElement ? from : undefined;
    }
  }
  async function close() {
    const back = before;
    before = undefined;
    arrival = undefined;
    await tick();
    if (back?.isConnected) back.focus();
  }

  $effect(() => {
    const state = appState.state;
    if (!state) return;
    const found = arrivals.see(openedEntries(state, machine, dismissedAt));
    // Held while the session doesn't yet say whether the core opens links; dropped if it does.
    if (found && opensLinks !== true && document.visibilityState === 'visible') arrival = found;
  });

  // The arrival as the state has it now: gone when its entry is gone or dismissed (in the
  // overview's list too), and showing its current address if that changed. A collection shown again
  // is the same one, so the bar stays as it is, with what has focus in it.
  const current = $derived.by(() => {
    void dismissals.version;
    const was = arrival;
    if (!was) return undefined;
    return openedEntries(appState.state, machine, dismissedAt).find(
      (e) =>
        e.key === was.key &&
        (time(e.opened) === time(was.opened) ||
          (e.kind === 'collection' && time(e.opened) > time(was.opened))),
    );
  });

  // A core that opens links itself has no use for the banner: drop what was held.
  $effect(() => {
    if (opensLinks === true) arrival = undefined;
  });

  // On the reader of that same document, or the page of that collection, the banner has nothing to
  // say.
  const reading = $derived.by(() => {
    if (current?.kind === 'collection') {
      return page.route.id?.startsWith('/files/m/') === true && page.params.id === current.key;
    }
    if (current?.kind !== 'document') return false;
    const target = readerTarget(page.params.path ?? '');
    return page.route.id?.startsWith('/files/d/') === true
      ? target?.id === current.key && target.path === current.path
      : false;
  });
  // Where the person decides something it would move the answers, at a moment an agent chooses. It
  // shows once they have answered, or leave.
  const quiet = $derived(isQuietPage(page.url.pathname) && !answered.here);
  // Read as it came: going back to the overview doesn't banner a document just read.
  $effect(() => {
    if (reading) arrival = undefined;
  });
  const visible = $derived(
    current && opensLinks === false && !reading && !quiet ? current : undefined,
  );
  // Gone by any route: what it remembered of focus is stale.
  $effect(() => {
    if (!visible) before = undefined;
  });
</script>

<div role="status" class="live">
  {#if visible}
    <div class="opened" data-opened-banner onfocusin={took}>
      <p>
        <bdi>{visible.requester}</bdi> opened {#if visible.count}<bdi>{visible.title}</bdi>, {visible.count}{:else}<bdi>
            {visible.inSentence}
          </bdi>{/if}{visible.kind === 'passthrough' ? ` on ${visible.where}` : ''}.
      </p>
      <div class="actions">
        <!-- eslint-disable svelte/no-navigation-without-resolve -- href is the app's own path, or a passthrough's network address -->
        {#if visible.kind === 'passthrough'}
          <a
            class="open"
            href={visible.href}
            target="_blank"
            rel="noopener"
            aria-label={`Open ${visible.title} in browser`}
            onclick={close}
          >
            Open in browser
          </a>
        {:else}
          <a class="open" href={visible.href} aria-label={`Open ${visible.title}`} onclick={close}>
            Open
          </a>
        {/if}
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
        <button
          type="button"
          class="later"
          aria-label={`Not now, ${visible.title}`}
          onclick={close}
        >
          Not now
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .live {
    flex: none;
  }

  .opened {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 6px var(--nh-gutter);
    background: var(--nh-raised);
    border-bottom: 1px solid var(--nh-line);
    color: var(--nh-body);
    font-size: 14px;
  }

  p {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    gap: 4px;
  }

  .open,
  button {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }

  .open {
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  .later {
    background: transparent;
    color: var(--nh-muted);
  }

  .open:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--nh-text);
    outline-offset: 2px;
  }
</style>
