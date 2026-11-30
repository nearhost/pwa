<script lang="ts">
  // Add a project: the project form, with server=<name> choosing the machine to start with (as
  // adding a server from the form comes back with).
  import { page } from '$app/state';
  import ProjectForm from '#lib/setup/project/ProjectForm.svelte';

  const server = page.url.searchParams.get('server') || undefined;
</script>

<ProjectForm mode="add" {server} />
