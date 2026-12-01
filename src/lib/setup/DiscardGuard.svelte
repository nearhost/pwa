<script lang="ts">
  // Asks before a form with changes is left, by Cancel or by any other navigation. Put it in the
  // form's page; `dirty` is whether there is anything to lose (false once it is saved, before
  // going on). Never window.confirm: it is the app's own dialog.
  import { beforeNavigate, goto } from '$app/navigation';
  import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
  import { DiscardGate } from './guard.svelte.js';

  let { dirty, onask }: { dirty: boolean; onask?: () => void } = $props();

  const gate = new DiscardGate(
    () => dirty,
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is a navigation's own
    (to) => goto(to),
    () => onask?.(),
  );
  beforeNavigate((navigation) => gate.intercept(navigation));
</script>

<ConfirmDialog
  open={gate.asking}
  title="Discard this?"
  confirmLabel="Discard"
  busyLabel="Discarding…"
  cancelLabel="Keep editing"
  onconfirm={() => gate.discard()}
  oncancel={() => gate.keep()}
>
  What you changed here is not saved.
</ConfirmDialog>
