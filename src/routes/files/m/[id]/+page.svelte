<script lang="ts">
  // One collection: the images, video and audio an agent showed together, on one page.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { appState } from '#lib/state.svelte.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import { requesterName } from '#lib/approvals/model.js';
  import { openedLabel, whereOf } from '#lib/documents/model.js';
  import { agentText, filesCount, findCollection, nameOf } from '#lib/files/model.js';
  import Grid from '#lib/media/Grid.svelte';

  const machine = $derived(appState.session?.machine || 'this machine');
  const id = $derived(page.params.id ?? '');
  const found = $derived(findCollection(appState.state, id));

  // How long files that were just allowed may take to appear in the state before the page says that
  // they aren't served.
  const openingWait = 5000;

  // The collection that there is no more waiting for: it was here, or its time is up.
  let settled = $state<string>();
  const opening = $derived(!found && !!page.state.opening && settled !== id);
  $effect(() => {
    if (found) settled = found.ID;
  });
  $effect(() => {
    if (!opening) return;
    const waited = id;
    const timer = setTimeout(() => (settled = waited), openingWait);
    return () => clearTimeout(timer);
  });
</script>

<div class="collection">
  <div class="bar">
    <a class="back" href={resolve('/files')} aria-label="Back to files">
      <Icon name="back" size={22} stroke={2} />
    </a>
    <div class="title">
      <h1>
        {#if found}<bdi>{nameOf(found)}</bdi>{:else}Files{/if}
      </h1>
      {#if found}
        {@const opened = openedLabel(found.Opened)}
        <span class="sub">
          <bdi>{agentText(requesterName(found.Requester))}</bdi> on
          <bdi>{whereOf(found.Server, machine)}</bdi> · {filesCount(
            found.Files.length,
          )}{#if opened}<time datetime={found.Opened}>{` · ${opened}`}</time>{/if}
        </span>
      {/if}
    </div>
  </div>

  <ConnectionNotice waits="reading" />

  {#if !appState.state}
    <p class="quiet" role="status">
      {appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}
    </p>
  {:else if opening}
    <p class="quiet" role="status">Opening…</p>
  {:else if !found}
    <div class="panel">
      <span class="icon"><Icon name="document" size={44} /></span>
      <p>These files aren’t served any more</p>
      <a class="text-link" href={resolve('/files')}>Go to files</a>
    </div>
  {:else}
    {#key found.ID}<Grid collection={found} {machine} />{/key}
  {/if}
</div>

<style>
  .collection {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 64px;
    padding: 8px 12px;
    background: var(--nh-surface);
    border-bottom: 1px solid var(--nh-line);
  }

  .back {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: var(--nh-radius-m);
    color: var(--nh-text);
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  .back:hover {
    background: var(--nh-raised);
  }

  .back:active {
    transform: scale(0.96);
  }

  .title {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-family: var(--nh-font-body);
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    color: var(--nh-muted);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .back:focus-visible,
  .text-link:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .collection > :global(.notice) {
    margin: 12px 12px 0;
  }

  .quiet {
    margin: 0;
    padding: 20px;
    color: var(--nh-muted);
  }

  .panel {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 24px 36px 60px;
    text-align: center;
  }

  .panel .icon {
    display: flex;
    color: var(--nh-muted);
  }

  .panel p {
    margin: 0;
    color: var(--nh-body);
  }

  .text-link {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    color: var(--nh-text);
    text-underline-offset: 3px;
    text-decoration-color: var(--nh-muted);
  }

  @media (max-width: 599px) {
    .bar {
      gap: 4px;
      padding: 8px;
    }

    /* As in the canvas: there is no room for it. */
    time {
      display: none;
    }
  }
</style>
