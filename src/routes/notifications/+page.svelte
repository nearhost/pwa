<script lang="ts">
  // The notifications, newest first, with ?open=<id>&core=<core> one of them in full, and with
  // ?settings what this device is notified about: a view of its own, so that the list keeps its
  // place. While the core can't be reached it lists those this device kept from its pushes, so it
  // is the one page the offline view doesn't replace.
  //
  // A tap on a pushed notification with an external link comes here with &go on iOS, where only the
  // app's own window can open Safari: the page goes straight on, once. The link is only ever the
  // stored notification's or the core's record's, never one from the address.
  import { onDestroy, onMount, untrack } from 'svelte';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Detail from '#lib/notifications/Detail.svelte';
  import DoneBar from '#lib/notifications/DoneBar.svelte';
  import Enable from '#lib/notifications/Enable.svelte';
  import Settings from '#lib/notifications/Settings.svelte';
  import Row from '#lib/notifications/Row.svelte';
  import { leave } from '#lib/notifications/leave.js';
  import { openQuery, wayOut } from '#lib/notifications/links.js';
  import {
    listWith,
    load,
    markOpen,
    markRead,
    notifications,
    untilAnswered,
  } from '#lib/notifications/list.svelte.js';
  import { sameRecord, type Ref, type Shown } from '#lib/notifications/model.js';
  import type { PushPayload } from '#lib/notifications/payload.js';
  import { hasPushSettings, opens } from '#lib/notifications/push.svelte.js';
  import { allStored, stored } from '#lib/notifications/stored.js';
  import { within } from '#lib/notifications/within.js';
  import { readLastSeen } from '#lib/offline/model.js';
  import { appState, retry } from '#lib/state.svelte.js';
  import Icon from '#lib/ui/Icon.svelte';

  // The device's storage may never answer; the core is asked then.
  const storageTimeout = 2000;

  // How long a tap waits for a core that didn't answer at first, as on a phone whose Wi-Fi or VPN
  // is still waking. Two requests that hang to their own limit of 8 s fit in it, with the wait
  // between them. Later than that the person has moved on, and the link is there to tap.
  const goLimit = 20_000;

  const way = opens();
  const lastSeen = readLastSeen();
  const machine = $derived(appState.session?.machine || lastSeen?.machine || 'this machine');
  // Lost, until it is live again: through the tries in between too.
  const unreachable = $derived(!!appState.lostSince);
  const live = $derived(appState.connection === 'live');

  // No answer while it isn't live is the connection's to say.
  const failing = $derived(live && !!notifications.error);

  let heading = $state<HTMLElement>();

  // ---- one of them

  const id = $derived(page.url.searchParams.get('open') ?? '');
  // Which core made it. An address from an older version of the app, or from a sender, has none.
  const core = $derived(page.url.searchParams.get('core') ?? '');
  const settings = $derived(!id && page.url.searchParams.has('settings'));
  // As this device kept it from its push, for the one last opened.
  let kept = $state.raw<PushPayload>();
  let looking = $state(true);
  // Storage failed, or was too slow to say whether it has it.
  let unreadable = $state(false);
  // It goes on to its link as soon as the core has answered with it.
  let goes = $state(false);
  // The one that is open. Who sent it is known once the push is found here: see sameRecord.
  const refOf = (id: string, core: string): Ref =>
    core ? { id, core, source: kept?.source } : { id };
  const ref = $derived(refOf(id, core));
  const listed = $derived(notifications.items.find((n) => sameRecord(n, ref)));
  // The core's record stays on the screen when a newer one takes its place in the list.
  let last = $state.raw<Shown>();
  $effect(() => {
    if (listed) last = listed;
  });
  const record = $derived(listed ?? (last && sameRecord(last, ref) ? last : undefined));
  const shown = $derived<Shown | undefined>(
    record ?? (kept && sameRecord(kept, { id, core }) ? kept : undefined),
  );
  // What the push left out is on the core, unless a newer one has replaced it there.
  const missing = $derived.by(() => {
    if (record || !shown?.cut) return '';
    if (goes) {
      return `Asking ${machine} for the rest. If it has a link, that opens as soon as ${machine} answers.`;
    }
    if (live && notifications.status === 'loaded' && !notifications.loading) {
      return `This is what the push carried. ${machine} no longer keeps the rest.`;
    }
    return `The rest shows once ${machine} answers.`;
  });

  $effect(() => {
    const read = shown;
    if (read) untrack(() => markOpen(read));
  });

  // Ended by the next arrival here and on leaving: what it was waiting for then does nothing more.
  let arrival: AbortController | undefined;
  onDestroy(() => arrival?.abort());

  // Has the arrival stay on this page: nobody is sent to Safari who has left, or looked away.
  let stay = () => {};
  beforeNavigate(() => stay());
  // SvelteKit begins a navigation only a frame or more after the click, in which the core could
  // answer: a tap on a link is the person leaving already.
  function onclick(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('a[href]')) stay();
  }
  function onvisibilitychange() {
    if (document.visibilityState === 'hidden') stay();
  }

  // A load of the page and a navigation within the app alike.
  afterNavigate(({ to, type, shallow }) => {
    if (!to || shallow) return;
    arrival?.abort();
    arrival = new AbortController();
    const query = to.url.searchParams;
    const open = query.get('open') ?? '';
    const by = query.get('core') ?? '';
    const go = query.has('go');
    if (go) {
      // Out of the address before anything else, so that no reload or return goes again. Not with
      // SvelteKit's own: it notes the address it replaces, and a reload would bring that back.
      const clean = open ? openQuery({ id: open, core: by }) : '';
      history.replaceState(history.state, '', location.pathname + clean);
    }
    kept = undefined;
    looking = !!open;
    unreadable = false;
    goes = false;
    stay = () => {};
    if (open) void arrive(open, by, go && type !== 'popstate', arrival.signal);
  });

  async function arrive(open: string, by: string, go: boolean, left: AbortSignal) {
    const record = () => notifications.items.find((n) => sameRecord(n, refOf(open, by)));
    // Goes on, once, if there is a link to go to.
    const goOn = () => {
      if (!go || appState.connection === 'signed-out') return;
      const url = wayOut(kept?.link, way) ?? wayOut(record()?.link, way);
      if (!url) return;
      go = false;
      leave(url);
    };
    const lookHere = async () => {
      const found = await within<PushPayload | 'failed' | undefined>(
        stored(open, by),
        storageTimeout,
        'failed',
      );
      if (left.aborted) return;
      unreadable = found === 'failed';
      if (found && found !== 'failed') kept = found;
      goOn();
    };
    // The core has those not stored here, and the links too long for a push.
    const asks = () => !record() && (!kept || !!kept.cut);

    const over = new AbortController();
    const end = () => over.abort();
    left.addEventListener('abort', end, { once: true });
    stay = () => {
      go = false;
      goes = false;
      end();
    };

    // This device's own first: a tap opens its link without waiting for the network.
    await lookHere();
    if (left.aborted) return;
    if (kept) looking = false;
    if (asks()) {
      const limit = setTimeout(end, goLimit);
      const answered = untilAnswered(over.signal);
      await Promise.race([load(), answered]);
      if (!left.aborted) goOn();
      if (!left.aborted && go && asks()) {
        goes = true;
        await answered;
        if (!left.aborted) goOn();
        // The push may have been stored since.
        if (!left.aborted && go) await lookHere();
      }
      clearTimeout(limit);
    }
    if (left.aborted) return;
    looking = false;
    goes = false;
  }

  // ---- all of them

  let keptAll = $state.raw<PushPayload[]>();
  let keptFailed = $state(false);
  async function readKept() {
    const all = await within<PushPayload[] | undefined>(allStored(), storageTimeout, undefined);
    keptFailed = !all;
    // One read that fails takes nothing from what an earlier one gave.
    if (all) keptAll = all;
  }
  // Read when they are needed, and again when the app is back in front, for what came meanwhile.
  $effect(() => {
    if (unreachable && !id) void readKept();
  });
  // The core's list once it has loaded, with the stored ones added while the core is away: the rows
  // stay as they are when the connection drops. Until it has, the stored ones alone.
  const items = $derived.by((): Shown[] | undefined => {
    const loaded = notifications.status === 'loaded';
    if (!unreachable) return loaded ? notifications.items : undefined;
    return keptAll || loaded ? listWith(keptAll ?? []) : undefined;
  });
  const unread = $derived(items?.some((n) => n.read === false) ?? false);

  // What the ages count from.
  let now = $state.raw(new Date());
  onMount(() => {
    const again = () => {
      now = new Date();
      if (unreachable && !id && document.visibilityState === 'visible') void readKept();
    };
    const timer = setInterval(() => (now = new Date()), 30_000);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  });
</script>

<svelte:document onclickcapture={onclick} {onvisibilitychange} />
<svelte:window onpopstate={() => stay()} />

{#snippet tooOld()}
  <p class="quiet">
    <bdi>{machine}</bdi> runs a version of Nearhost that is too old for notifications. Update it to get
    them.
  </p>
{/snippet}

{#snippet failed()}
  <div class="notice" role="alert">
    <p>Couldn't read the notifications: {notifications.error}</p>
    <button type="button" class="plain" onclick={() => load()}>Try again</button>
  </div>
{/snippet}

<div class="notifications">
  {#if id || settings}
    <a class="back" href={resolve('/notifications')}>
      <Icon name="back" size={18} stroke={2} />All notifications
    </a>
  {/if}
  {#if settings}
    {#if notifications.status === 'unsupported'}
      <h1>Notification settings</h1>
      {@render tooOld()}
    {:else}
      <Settings />
    {/if}
  {:else if id}
    {#if shown}
      {#key JSON.stringify([shown.core, shown.id])}<Detail n={shown} opens={way} {missing} />{/key}
    {:else}
      <h1>Notification</h1>
      {#if notifications.status === 'unsupported'}
        {@render tooOld()}
      {:else if failing && !notifications.loading}
        {@render failed()}
      {:else if looking || notifications.loading}
        <p class="quiet" role="status">
          Looking for it…
          {#if goes}Its link opens as soon as <bdi>{machine}</bdi> answers.{/if}
        </p>
      {:else if unreachable}
        <p class="quiet" role="status">
          Can't reach <bdi>{machine}</bdi>, and
          {unreadable
            ? "the notifications kept on this device couldn't be read."
            : "this device hasn't kept that notification."}
        </p>
      {:else if notifications.status === 'loaded'}
        <p class="quiet" role="status">That notification is no longer kept.</p>
      {:else}
        <p class="quiet" role="status">Looking for it…</p>
      {/if}
    {/if}
  {:else}
    <div class="top">
      <h1 tabindex="-1" bind:this={heading}>Notifications</h1>
      {#if items?.length && notifications.status === 'loaded'}
        <!-- aria-disabled, not disabled, so it keeps the focus once it has done its work. -->
        <button type="button" class="plain" aria-disabled={!unread} onclick={() => void markRead()}>
          Mark all read
        </button>
      {/if}
      {#if hasPushSettings() && notifications.status !== 'unsupported'}
        <!-- eslint-disable svelte/no-navigation-without-resolve -- resolve's path with a query -->
        <a
          class="settings"
          href={`${resolve('/notifications')}?settings`}
          aria-label="Notification settings"
        >
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
          <Icon name="settings" size={22} />
        </a>
      {/if}
    </div>

    {#if !unreachable}<Enable onclose={() => heading?.focus()} />{/if}

    {#if unreachable}
      <div class="notice" role="status">
        <p>
          Can't reach <bdi>{machine}</bdi>.
          {#if items?.length}
            These are the ones kept on this device.
          {:else if keptFailed}
            The notifications kept on this device couldn't be read.
          {:else if items}
            This device has kept no notifications.
          {/if}
        </p>
        <button
          type="button"
          class="plain"
          aria-disabled={appState.connection === 'connecting'}
          onclick={() => {
            if (appState.connection !== 'connecting') retry();
          }}
        >
          {appState.connection === 'connecting' ? 'Trying…' : 'Try again'}
        </button>
      </div>
    {:else if failing}
      {@render failed()}
    {/if}

    {#if !unreachable && notifications.status === 'unsupported'}
      {@render tooOld()}
    {:else if items?.length}
      <ul>
        {#each items as n (JSON.stringify([n.core, n.id]))}<Row {n} {now} />{/each}
      </ul>
    {:else if items && !unreachable}
      <div class="empty">
        <Icon name="bell" size={44} />
        <h2>No notifications yet.</h2>
        <p>
          When something needs you, or a script runs <code>nearhost notify</code>, it appears here.
        </p>
      </div>
    {:else if !unreachable && !failing}
      <p class="quiet" role="status">
        {live ? 'Reading the notifications…' : `Connecting to ${machine}…`}
      </p>
    {/if}
  {/if}
  {#if !settings}<DoneBar />{/if}
</div>

<style>
  .notifications {
    display: flex;
    flex-direction: column;
    gap: 20px;
    min-height: 100%;
    max-width: 760px;
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-height: 44px;
  }

  h1 {
    flex: 1 0 auto;
    max-width: 100%;
    margin: 0;
    font-size: 30px;
    letter-spacing: -0.02em;
  }

  h1:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .quiet {
    color: var(--nh-muted);
  }

  .back {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    margin: -10px 0 -10px -4px;
    padding-right: 10px;
    border-radius: var(--nh-radius-m);
    color: var(--nh-muted);
    font-weight: 600;
    text-decoration: none;
  }

  .back:hover {
    color: var(--nh-text);
  }

  .plain {
    flex: none;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: none;
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .settings {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: var(--nh-radius-m);
    color: var(--nh-muted);
  }

  .settings:hover {
    background: var(--nh-raised);
    color: var(--nh-text);
  }

  .plain[aria-disabled='true'] {
    color: var(--nh-muted);
    cursor: default;
  }

  .back:focus-visible,
  .settings:focus-visible,
  .plain:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 10px 12px 10px 16px;
    border-radius: var(--nh-radius-l);
    background: var(--pwa-warn-bg);
    border: 1px solid var(--pwa-warn-line);
    color: var(--pwa-warn-body);
  }

  .notice p {
    flex: 1 1 200px;
    min-width: 0;
  }

  .notice .plain {
    border-color: var(--pwa-warn-line);
  }

  ul {
    margin: 0;
    padding: 4px;
    list-style: none;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  ul :global(li + li) {
    border-top: 1px solid var(--nh-line);
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 60px 24px;
    color: var(--nh-muted);
    text-align: center;
  }

  h2 {
    margin: 0;
    color: var(--nh-text);
    font-family: var(--nh-font-display);
    font-size: 22px;
    font-weight: 600;
  }

  .empty p {
    max-width: 420px;
    color: var(--nh-body);
    line-height: 1.55;
  }

  code {
    font-family: var(--nh-font-mono);
    font-size: 0.9em;
  }

  @media (max-width: 599px) {
    .notifications {
      gap: 18px;
    }

    h1 {
      font-size: 24px;
    }
  }
</style>
