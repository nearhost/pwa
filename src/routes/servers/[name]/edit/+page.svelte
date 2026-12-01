<script lang="ts">
  // Edit a server: the server form on what the core has saved for it. `local` and a name the core
  // doesn't know show the not-found view.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { ApiError } from '#lib/api/client.js';
  import type { Problem, ServerSetup } from '#lib/api/types.js';
  import ProblemNotice from '#lib/setup/ProblemNotice.svelte';
  import ServerForm from '#lib/setup/servers/ServerForm.svelte';
  import { problemOf } from '#lib/setup/servers/connect.svelte.js';
  import NotFound from '#lib/shell/NotFound.svelte';
  import { apiClient, appState } from '#lib/state.svelte.js';

  const name = $derived(page.params.name ?? '');
  const ready = $derived(appState.connection === 'live' || !!appState.session);

  let loaded:
    { name: string; server?: ServerSetup; missing?: boolean; problem?: Problem } | undefined =
    $state();
  let asked = '';

  function read(target: string) {
    asked = target;
    apiClient()
      .get('/v1/setup/servers/{name}', { params: { name: target } })
      .then((server) => {
        if (target === name) loaded = { name: target, server };
      })
      .catch((error) => {
        if (target !== name) return;
        if (error instanceof ApiError && error.status === 404)
          loaded = { name: target, missing: true };
        else loaded = { name: target, problem: problemOf(error) };
      });
  }

  // Read once the core has answered, and again for another server's name.
  $effect(() => {
    const target = name;
    if (!ready || asked === target || target === 'local') return;
    read(target);
  });

  const current = $derived(loaded?.name === name ? loaded : undefined);
</script>

{#if name === 'local' || current?.missing}
  <NotFound />
{:else if current?.server}
  {#key current.server.name}
    <ServerForm mode="edit" initial={current.server} />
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
