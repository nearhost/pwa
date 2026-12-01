<script lang="ts">
  // Add a server: the server form, connecting from the core's machine before it is added. With
  // then=project it goes back to the project form with the new server chosen.
  import ServerForm from '#lib/setup/servers/ServerForm.svelte';
</script>

<ServerForm mode="add" />
