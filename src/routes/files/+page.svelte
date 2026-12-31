<script lang="ts">
  // What agents have had Nearhost serve, documents and media in one list, newest first; what will
  // come when there is none.
  import { appState } from '#lib/state.svelte.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import FilesList from '#lib/files/FilesList.svelte';
  import NoFiles from '#lib/files/NoFiles.svelte';
  import { filesList } from '#lib/files/model.js';

  const machine = $derived(appState.session?.machine || 'this machine');
  const entries = $derived(filesList(appState.state, machine));
</script>

<div class="files">
  <h1>Files</h1>

  <ConnectionNotice waits="reading" />

  {#if !appState.state}
    <p class="quiet" role="status">
      {appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}
    </p>
  {:else if entries.length === 0}
    <NoFiles />
  {:else}
    <FilesList {entries} {machine} />
  {/if}
</div>

<style>
  .files {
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
    .files {
      gap: 18px;
    }

    h1 {
      font-size: 24px;
    }
  }
</style>
