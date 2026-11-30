<script lang="ts">
  // Add a project: the project form, with server=<name> choosing the machine to start with (as
  // adding a server from the form comes back with), or proposal=<id> starting from an agent's
  // proposal that waits. The proposal is kept as it was when the form opened, so the form can say
  // it ended and still add the project; one not waiting at open says so instead of a form.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { contextOf, originName, proposalView, type Proposal } from '#lib/approvals/model.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import { appState } from '#lib/state.svelte.js';
  import ProjectForm from '#lib/setup/project/ProjectForm.svelte';

  const server = $derived(page.url.searchParams.get('server') || undefined);
  const id = $derived(page.url.searchParams.get('proposal') || undefined);

  let kept: Proposal | undefined = $state();
  $effect.pre(() => {
    if (kept && kept.ID !== id) kept = undefined;
    if (!id || kept) return;
    const found = appState.state?.approvals?.find((a) => a.id === id)?.proposal;
    if (found) kept = found;
  });
  const machine = $derived(appState.session?.machine || 'this machine');
  // A proposal from a server Nearhost no longer has can only be declined, in the request.
  const addable = $derived(
    !kept || proposalView(kept, contextOf(appState.state, machine, Date.now())).canAdd,
  );
</script>

{#if !id}
  <ProjectForm mode="add" {server} />
{:else if kept && !addable}
  <div class="gone">
    <h1>This project can’t be added.</h1>
    <p>
      {originName(kept.Origin, contextOf(appState.state, machine, Date.now()))} is no longer in Nearhost,
      so this project can’t be added. Decline it to tell the agent.
    </p>
    <p>
      <a href={resolve('/approve/[id]', { id: kept.ID })}>Back to the request</a>
    </p>
  </div>
{:else if kept}
  <ProjectForm mode="add" proposal={kept} />
{:else if appState.state}
  <div class="gone">
    <h1>This request is no longer waiting.</h1>
    <p>
      <a href={resolve('/')}>Back to the overview</a>
    </p>
    <p>
      <a href={resolve('/add/project')}>Add a project</a>
    </p>
  </div>
{:else}
  <div class="gone">
    <h1>Add a project</h1>
    <ConnectionNotice waits="adding" />
    <p>{appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}</p>
  </div>
{/if}

<style>
  .gone {
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: flex-start;
  }

  .gone p {
    margin: 0;
  }

  .gone a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    color: var(--nh-accent);
    font-weight: 600;
    text-decoration: none;
  }
</style>
