<script lang="ts">
  // One collection: the images, video and audio an agent showed together, on one page.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { appState } from '#lib/state.svelte.js';
  import { requesterName } from '#lib/approvals/model.js';
  import { openedLabel, whereOf } from '#lib/documents/model.js';
  import { agentText, filesCount, findCollection, nameOf } from '#lib/files/model.js';
  import Bar from '#lib/media/Bar.svelte';
  import Grid from '#lib/media/Grid.svelte';
  import Served from '#lib/media/Served.svelte';

  const machine = $derived(appState.session?.machine || 'this machine');
  const id = $derived(page.params.id ?? '');
  const found = $derived(findCollection(appState.state, id));
</script>

<Bar href={resolve('/files')} back="Back to files" title={found ? nameOf(found) : 'Files'}>
  {#snippet sub()}
    {#if found}
      {@const opened = openedLabel(found.Opened)}
      <span class="sub">
        <bdi>{agentText(requesterName(found.Requester))}</bdi> on
        <bdi>{whereOf(found.Server, machine)}</bdi> · {filesCount(
          found.Files.length,
        )}{#if opened}<time datetime={found.Opened}>{` · ${opened}`}</time>{/if}
      </span>
    {/if}
  {/snippet}
</Bar>
<Served {id} {found} {machine}>
  {#snippet children(collection)}<Grid {collection} {machine} />{/snippet}
</Served>

<style>
  .sub {
    color: var(--nh-muted);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 599px) {
    /* As in the canvas: there is no room for it. */
    time {
      display: none;
    }
  }
</style>
