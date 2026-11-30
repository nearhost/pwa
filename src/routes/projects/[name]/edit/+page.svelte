<script lang="ts">
  // Edit a project: the project form on what the core has saved for it. An unknown name shows the
  // not-found view.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { ApiError } from '#lib/api/client.js';
  import type { Problem, ProjectSetup } from '#lib/api/types.js';
  import ProblemNotice from '#lib/setup/ProblemNotice.svelte';
  import ProjectForm from '#lib/setup/project/ProjectForm.svelte';
  import { problemOf } from '#lib/setup/problems.js';
  import NotFound from '#lib/shell/NotFound.svelte';
  import { apiClient, appState } from '#lib/state.svelte.js';

  const name = $derived(page.params.name ?? '');
  const ready = $derived(appState.connection === 'live' || !!appState.session);

  let loaded:
    { name: string; project?: ProjectSetup; missing?: boolean; problem?: Problem } | undefined =
    $state();
  let asked = '';

  function read(target: string) {
    asked = target;
    apiClient()
      .get('/v1/setup/projects/{name}', { params: { name: target } })
      .then((project) => {
        if (target === name) loaded = { name: target, project };
      })
      .catch((error) => {
        if (target !== name) return;
        if (error instanceof ApiError && error.status === 404)
          loaded = { name: target, missing: true };
        else loaded = { name: target, problem: problemOf(error) };
      });
  }

  // Read once the core has answered, and again for another project's name.
  $effect(() => {
    const target = name;
    if (!ready || asked === target) return;
    read(target);
  });

  const current = $derived(loaded?.name === name ? loaded : undefined);
</script>

{#if current?.missing}
  <NotFound />
{:else if current?.project}
  {#key current.project.name}
    <ProjectForm mode="edit" initial={current.project} />
  {/key}
{:else if current?.problem}
  <ProblemNotice problem={current.problem} />
  <p>
    <button
      type="button"
      onclick={() => {
        loaded = undefined;
        read(name);
      }}
    >
      Try again
    </button>
  </p>
  <p><a href={resolve('/')}>Go to the overview</a></p>
{:else}
  <p class="quiet" role="status">Reading {name}…</p>
{/if}

<style>
  .quiet {
    color: var(--nh-muted);
  }
</style>
