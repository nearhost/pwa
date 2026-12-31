<script lang="ts">
  // The overview: what waits for the user, then every project grouped by the machine it runs on,
  // with search; the empty state when nothing is served yet. It offers notifications, once.
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { appState } from '#lib/state.svelte.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import EmptyOverview from '#lib/overview/EmptyOverview.svelte';
  import MachineGroup from '#lib/overview/MachineGroup.svelte';
  import { addressDomain, filterGroups, groupByMachine } from '#lib/overview/model.js';
  import OpenedList from '#lib/overview/OpenedList.svelte';
  import Enable from '#lib/notifications/Enable.svelte';
  import WaitingList from '#lib/approvals/WaitingList.svelte';

  let query = $state('');
  let heading = $state<HTMLElement>();

  const machine = $derived(appState.session?.machine || 'this machine');
  const networked = $derived(appState.session?.networked ?? false);
  const live = $derived(appState.connection === 'live');
  const groups = $derived(appState.state ? groupByMachine(appState.state, machine) : []);
  const shown = $derived(filterGroups(groups, query));
  // An example address for the empty state, under the network's domain when the page is on it.
  const example = $derived(`storefront.${addressDomain(page.url.hostname)}`);
</script>

<div class="overview">
  <div class="top">
    <h1 tabindex="-1" bind:this={heading}>Overview</h1>
    {#if groups.length > 0}
      <label class="search">
        <Icon name="search" size={18} />
        <span class="visually-hidden">Filter projects</span>
        <input type="search" placeholder="Filter by name" bind:value={query} />
      </label>
      <a class="add" href={resolve('/add/project')}>
        <Icon name="plus" size={18} stroke={2} />Add project
      </a>
    {/if}
  </div>

  <ConnectionNotice />

  <OpenedList />

  <WaitingList />

  <!-- Below what waits, whose buttons it must not push away from under a finger as it comes. -->
  <Enable once onclose={() => heading?.focus()} />

  {#if !appState.state}
    <p class="quiet" role="status">
      {appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}
    </p>
  {:else if groups.length === 0}
    <EmptyOverview {machine} {example} />
  {:else if shown.length === 0}
    <p class="quiet">No project matches “{query.trim()}”.</p>
  {:else}
    {#each shown as group (group.key)}
      <MachineGroup
        {group}
        serverStatus={group.local ? undefined : appState.state.servers?.[group.key]?.status}
        serverMessage={group.local ? undefined : appState.state.servers?.[group.key]?.message}
        agentNotice={group.local
          ? undefined
          : (appState.state.servers?.[group.key]?.health?.AgentReport?.title ?? undefined)}
        {networked}
        {live}
      />
    {/each}
  {/if}
</div>

<style>
  .overview {
    display: flex;
    flex-direction: column;
    gap: 24px;
    min-height: 100%;
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 16px;
  }

  h1 {
    flex: 1;
    margin: 0;
    font-size: 30px;
    letter-spacing: -0.02em;
  }

  h1:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 260px;
    height: 44px;
    padding: 0 14px;
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    border: 1px solid var(--nh-line);
    color: var(--nh-muted);
  }

  .search:focus-within {
    border-color: var(--nh-accent);
  }

  .search:has(input:focus-visible) {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: none;
    color: var(--nh-text);
    font: inherit;
    outline: none;
  }

  .add {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 16px;
    border-radius: var(--nh-radius-m);
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
    font-weight: 600;
    text-decoration: none;
    transition: transform 150ms ease-out;
  }

  .add:active {
    transform: scale(0.96);
  }

  .add:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .quiet {
    margin: 0;
    color: var(--nh-muted);
  }

  @media (max-width: 599px) {
    .overview {
      gap: 24px;
    }

    h1 {
      font-size: 24px;
    }

    .search {
      order: 3;
      width: 100%;
    }
  }
</style>
