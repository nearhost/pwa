<script lang="ts">
  import '#lib/styles/app.css';
  import type { Snippet } from 'svelte';
  import { onMount, untrack } from 'svelte';
  import { applyStoredAppearance } from '#lib/theme.js';
  import { watchDisplayMode } from '#lib/shell/display-mode.js';
  import Shell from '#lib/shell/Shell.svelte';
  import { createClient } from '#lib/api/client.js';
  import { rereads } from '#lib/reread.js';
  import { appState, followEnvelopes, followStream, startState } from '#lib/state.svelte.js';
  import { startLogs } from '#lib/preview/logs.svelte.js';
  import { page } from '$app/state';
  import Sidebar from '#lib/overview/Sidebar.svelte';
  import SectionTabs from '#lib/overview/SectionTabs.svelte';
  import NotPaired from '#lib/shell/NotPaired.svelte';
  import Offline from '#lib/shell/Offline.svelte';
  import { isSetupRoute } from '#lib/setup/routes.js';
  import UpdateBar from '#lib/shell/UpdateBar.svelte';
  import StoppedBar from '#lib/notifications/StoppedBar.svelte';
  import Banner from '#lib/notifications/Banner.svelte';
  import { arrived, dropAnswered, startBanners } from '#lib/notifications/banners.svelte.js';
  import { closeDelivered, showBadge } from '#lib/notifications/delivered.js';
  import {
    forgetNotifications,
    isKnownRead,
    notifications,
    startNotifications,
  } from '#lib/notifications/list.svelte.js';
  import { sayPresence, startPresence } from '#lib/notifications/presence.js';
  import { checkPush, confirmPush, isPushDue, push } from '#lib/notifications/push.svelte.js';
  import OpenedBanner from '#lib/shell/OpenedBanner.svelte';
  import { lostLong, readLastSeen, showOffline, writeLastSeen } from '#lib/offline/model.js';

  let { children }: { children: Snippet } = $props();

  // Before the first render, so the stored appearance and the band apply without a flash.
  applyStoredAppearance();
  const stopWatching = watchDisplayMode();
  onMount(() => {
    const stopLogs = startLogs();
    const stopBanners = startBanners();
    const stopNotifications = startNotifications(arrived);
    const stopState = startState(createClient());
    // At launch, when the connection is back and when the app is shown again: is this device still
    // pushed to? Tried again, as a check is, if it failed only for now.
    const pushAgain = rereads(checkPush, () => appState.connection === 'live');
    const stopPush = followStream((why) => {
      if (why === 'attached') void confirmPush().then(() => isPushDue() && pushAgain.ask());
      // Given in place of envelopes this app was too slow for, one of them perhaps a config.
      else pushAgain.ask();
    });
    // The core says this too once it has been linked with another, or no longer is.
    const stopConfig = followEnvelopes(({ kind }) => {
      if (kind === 'config') pushAgain.ask();
    });
    const stopPresence = startPresence();
    return () => {
      stopPresence();
      stopConfig();
      stopPush();
      pushAgain.stop();
      stopState();
      stopNotifications();
      stopBanners();
      stopLogs();
      stopWatching();
    };
  });

  // Signed out, the device keeps none of the notifications (what it stored goes in signOut).
  $effect(() => {
    if (appState.connection === 'signed-out') forgetNotifications();
  });

  // The core gives notifications to the open app from when this device takes pushes.
  $effect(() => {
    void push.state;
    untrack(sayPresence);
  });

  // The badge on the app's icon goes with the sections'. Until the core has said, it stays.
  const unread = $derived.by(() => {
    if (appState.connection === 'signed-out') return 0;
    if (!appState.state && notifications.status === 'waiting') return undefined;
    return notifications.unread;
  });
  $effect(() => {
    if (unread !== undefined) void showBadge(unread);
  });

  // With each state read, and each request that comes or ends: what says that a request waits goes
  // once it doesn't. Only then, as an old state lacks the requests that came since.
  $effect(() => {
    if (!appState.state) return;
    const waiting = new Set(appState.state.approvals?.map((a) => a.id));
    untrack(() => dropAnswered(waiting));
    void closeDelivered(({ approval }) => !!approval && !waiting.has(approval));
  });
  const read = $derived(notifications.read);
  $effect(() => {
    if (read.size > 0) void closeDelivered(({ id, ...n }) => !!id && isKnownRead({ id, ...n }));
  });

  // The machine and when it last answered, as this device last heard: a shell from the cache, with
  // no session read yet, still names the machine. Kept again each minute the core answers in.
  const lastSeen = readLastSeen();
  let keptMinute = 0;
  $effect(() => {
    const at = appState.lastAnswered;
    const name = appState.session?.machine;
    if (!at || !name) return;
    const minute = Math.floor(at.getTime() / 60_000);
    if (minute === keptMinute) return;
    keptMinute = minute;
    writeLastSeen({ machine: name, at });
  });
  const known = $derived(appState.session ? undefined : lastSeen?.machine);
  const lastAnswered = $derived(
    appState.lastAnswered ?? (appState.session ? undefined : lastSeen?.at),
  );

  // The offline view: at once when the core hasn't answered since the app loaded, after lostLong of
  // a lost connection otherwise. tick re-reads the clock when that time comes.
  let tick = $state(0);
  $effect(() => {
    const since = appState.lostSince;
    if (!since) return;
    const wait = since.getTime() + lostLong - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => tick++, wait);
    return () => clearTimeout(timer);
  });
  const offline = $derived.by(() => {
    void tick;
    // The one page with something to show then: the notifications this device kept.
    if (page.route.id === '/notifications') return false;
    return showOffline({
      connection: appState.connection,
      lostSince: appState.lostSince?.getTime(),
      answered: !!appState.lastAnswered,
      now: Date.now(),
    });
  });

  // Not paired, every route shows how to pair instead.
  const signedOut = $derived(appState.connection === 'signed-out');
  // A preview, the reader and a collection fill the space below the header.
  const fill = $derived(
    !signedOut &&
      !offline &&
      (page.route.id === '/projects/[name]' ||
        page.route.id === '/files/d/[...path]' ||
        page.route.id === '/files/m/[id]' ||
        page.route.id === '/files/m/[id]/[n]'),
  );
  const viewing = $derived(!signedOut && !offline && page.route.id === '/files/m/[id]/[n]');
  // The setup forms are full-screen: no sections beside or below them.
  const bare = $derived(!signedOut && !offline && isSetupRoute(page.route.id));
  const machine = $derived(appState.session?.machine || known || 'this machine');
  const line = $derived(
    {
      live: 'Live',
      connecting: 'Connecting…',
      lost: `Can't reach ${machine}`,
      'signed-out': 'Not paired',
    }[appState.connection],
  );
</script>

<!-- A preview, a document or a collection fills the space below the header; every other page has the sections. -->
{#snippet sidebar()}<Sidebar {known} dimmed={offline} />{/snippet}
{#snippet tabs()}<SectionTabs />{/snippet}
<Shell
  {fill}
  yields={viewing}
  sidebar={fill || bare ? undefined : sidebar}
  tabs={fill || bare ? undefined : tabs}
>
  {#snippet header()}
    <span class="machine-name" data-machine>{machine}</span>
    <span class="connection" data-connection={appState.connection} role="status">{line}</span>
  {/snippet}
  {#snippet notice()}<UpdateBar /><StoppedBar /><OpenedBanner /><Banner />{/snippet}
  {#if signedOut}
    <NotPaired />
  {:else if offline}
    <Offline {machine} {lastAnswered} />
  {:else}
    {@render children()}
  {/if}
</Shell>

<style>
  .machine-name {
    color: var(--nh-text);
  }

  .connection {
    margin-left: 10px;
    font-size: 14px;
  }

  .connection[data-connection='live'] {
    /* The web app's tokens: readable on the header in both schemes (5.3:1 and more). */
    color: var(--pwa-running);
  }

  .connection[data-connection='lost'] {
    color: var(--pwa-failed);
  }
</style>
