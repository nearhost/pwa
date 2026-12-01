<script lang="ts">
  // Shown inside the shell (the root layout) for an unknown path, or a route that failed to load.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import NotFound from '#lib/shell/NotFound.svelte';
</script>

{#if page.status === 404}
  <NotFound />
{:else}
  <h1>Something went wrong</h1>
  <p>{page.error?.message ?? 'The page could not be shown.'}</p>
  <p><a href={resolve('/')}>Go to the overview</a></p>
{/if}
