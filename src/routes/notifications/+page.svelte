<script lang="ts">
  // The notifications, newest first, and with ?open=<id> one of them in full. While the core can't
  // be reached it lists those this device kept from its pushes, so it is the one page the offline
  // view doesn't replace.
  //
  // A tap on a pushed notification with an external link comes here with &go on iOS, where only the
  // app's own window can open Safari: the page goes straight on, once. The link is only ever the
  // stored notification's or the core's record's, never one from the address.
  import { onDestroy, onMount, untrack } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Detail from '#lib/notifications/Detail.svelte';
  import Enable from '#lib/notifications/Enable.svelte';
  import Row from '#lib/notifications/Row.svelte';
  import { leave } from '#lib/notifications/leave.js';
  import { wayOut } from '#lib/notifications/links.js';
  import { listWith, load, markRead, notifications } from '#lib/notifications/list.svelte.js';
  import type { Shown } from '#lib/notifications/model.js';
  import type { PushPayload } from '#lib/notifications/payload.js';
  import { opens } from '#lib/notifications/push.svelte.js';
  import { allStored, stored } from '#lib/notifications/stored.js';
  import { within } from '#lib/notifications/within.js';
  import { readLastSeen } from '#lib/offline/model.js';
  import { appState, retry } from '#lib/state.svelte.js';
  import Icon from '#lib/ui/Icon.svelte';

  // The device's storage may never answer; the core is asked then.
  const storageTimeout = 2000;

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
  // As this device kept it from its push, for the one last opened.
  let kept = $state.raw<PushPayload>();
  let looking = $state(true);
  const listed = $derived(notifications.items.find((n) => n.id === id));
  // The core's record stays on the screen when a newer one takes its place in the list.
  let last = $state.raw<Shown>();
  $effect(() => {
    if (listed) last = listed;
  });
  const record = $derived(listed ?? (last?.id === id ? last : undefined));
  const shown = $derived<Shown | undefined>(record ?? (kept?.id === id ? kept : undefined));
  // What the push left out is on the core, unless a newer one has replaced it there.
  const missing = $derived.by(() => {
    if (record || !shown?.cut) return '';
    if (live && notifications.status === 'loaded' && !notifications.loading) {
      return `This is what the push carried. ${machine} no longer keeps the rest.`;
    }
    return `The rest shows once ${machine} answers.`;
  });

  $effect(() => {
    const read = shown?.id;
    if (read) untrack(() => void markRead([read]));
  });

  // Goes up with each arrival here and on leaving: what an earlier one was waiting for then does
  // nothing more, so nobody is sent to Safari from a page they have left.
  let arrivals = 0;
  onDestroy(() => arrivals++);

  // A load of the page and a navigation within the app alike.
  afterNavigate(({ to, type, shallow }) => {
    if (!to || shallow) return;
    const mine = ++arrivals;
    const query = to.url.searchParams;
    const open = query.get('open') ?? '';
    const go = query.has('go');
    if (go) {
      // Out of the address before anything else, so that no reload or return goes again. Not with
      // SvelteKit's own: it notes the address it replaces, and a reload would bring that back.
      const clean = open ? `?open=${encodeURIComponent(open)}` : '';
      history.replaceState(history.state, '', location.pathname + clean);
    }
    kept = undefined;
    looking = !!open;
    if (open) void arrive(open, go && type !== 'popstate', () => mine === arrivals);
  });

  async function arrive(open: string, go: boolean, current: () => boolean) {
    const goOn = (n: Shown | undefined): boolean => {
      const url = go && appState.connection !== 'signed-out' ? wayOut(n?.link, way) : undefined;
      if (url) leave(url);
      return !!url;
    };
    const record = () => notifications.items.find((n) => n.id === open);

    // This device's own first: a tap opens its link without waiting for the network.
    const n = await within(stored(open), storageTimeout, undefined);
    if (!current()) return;
    kept = n;
    if (n) looking = false;
    if (goOn(n) || goOn(record())) return;
    // The core has those not stored here, and the links too long for a push.
    if (!record() && (!n || n.cut)) {
      await load();
      if (!current()) return;
      goOn(record());
    }
    looking = false;
  }

  // ---- all of them

  let keptAll = $state.raw<PushPayload[]>();
  async function readKept() {
    keptAll = await within(allStored(), storageTimeout, []);
  }
  // Read when they are needed, and again when the app is back in front, for what came meanwhile.
  $effect(() => {
    if (unreachable && !id) void readKept();
  });
  const items = $derived<Shown[] | undefined>(
    unreachable
      ? keptAll && listWith(keptAll)
      : notifications.status === 'loaded'
        ? notifications.items
        : undefined,
  );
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
  {#if id}
    <a class="back" href={resolve('/notifications')}>
      <Icon name="back" size={18} stroke={2} />All notifications
    </a>
    {#if shown}
      {#key shown.id}<Detail n={shown} opens={way} {missing} />{/key}
    {:else}
      <h1>Notification</h1>
      {#if notifications.status === 'unsupported'}
        {@render tooOld()}
      {:else if looking || notifications.loading}
        <p class="quiet" role="status">Looking for it…</p>
      {:else if unreachable}
        <p class="quiet" role="status">
          Can't reach <bdi>{machine}</bdi>, and this device hasn't kept that notification.
        </p>
      {:else if failing}
        {@render failed()}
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
    </div>

    {#if !unreachable}<Enable onclose={() => heading?.focus()} />{/if}

    {#if unreachable}
      <div class="notice" role="status">
        <p>
          Can't reach <bdi>{machine}</bdi>.
          {#if items?.length}
            These are the ones kept on this device.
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
        {#each items as n (n.id)}<Row {n} {now} />{/each}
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
    gap: 4px 16px;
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

  .plain[aria-disabled='true'] {
    color: var(--nh-muted);
    cursor: default;
  }

  .back:focus-visible,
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
