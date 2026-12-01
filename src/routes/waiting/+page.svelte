<script lang="ts">
  // What waits for the user: each agent's request and each project's change, with a link to answer
  // it; the empty state when nothing waits.
  import { appState } from '#lib/state.svelte.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import NothingWaiting from '#lib/approvals/NothingWaiting.svelte';
  import WaitingList from '#lib/approvals/WaitingList.svelte';
  import { waitingCount } from '#lib/overview/model.js';

  const machine = $derived(appState.session?.machine || 'this machine');
  const waiting = $derived(waitingCount(appState.state));
</script>

<div class="waiting">
  <h1>Waiting for you</h1>

  <ConnectionNotice waits="reading" />

  {#if !appState.state}
    <p class="quiet" role="status">
      {appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}
    </p>
  {:else if waiting === 0}
    <NothingWaiting />
  {:else}
    <WaitingList />
  {/if}
</div>

<style>
  .waiting {
    display: flex;
    flex-direction: column;
    gap: 24px;
    min-height: 100%;
    max-width: 760px;
  }

  h1 {
    margin: 0;
    font-size: 30px;
    letter-spacing: -0.02em;
  }

  .quiet {
    margin: 0;
    color: var(--nh-muted);
  }

  @media (max-width: 599px) {
    .waiting {
      gap: 18px;
    }

    h1 {
      font-size: 24px;
    }
  }
</style>
