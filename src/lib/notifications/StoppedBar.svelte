<script lang="ts">
  // Notifications were on, and this device can no longer take them: a slim bar below the header, on
  // every screen, with Turn on again. It stays until they are on again, or off for good. The live
  // region is always there, so a screen reader announces the bar when it comes.
  import { push, turnOn } from './push.svelte.js';

  let turning = $state(false);

  async function again() {
    if (turning) return;
    turning = true;
    try {
      // Called in the tap itself: it asks for the permission before anything else.
      await turnOn();
    } finally {
      turning = false;
    }
  }
</script>

<div role="status" class="live">
  {#if push.state === 'stopped'}
    <div class="stopped" data-push-stopped>
      <div class="what">
        <p>Notifications stopped on this device.</p>
        {#if push.error}<p class="error">{push.error}</p>{/if}
      </div>
      <button type="button" aria-disabled={turning} onclick={again}>
        {turning ? 'Turning on…' : 'Turn on again'}
      </button>
    </div>
  {/if}
</div>

<style>
  /* Its own height in the shell's column, below the header. */
  .live {
    flex: none;
  }

  .stopped {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 6px var(--nh-gutter);
    background: var(--nh-raised);
    border-bottom: 1px solid var(--nh-line);
    color: var(--nh-body);
    font-size: 14px;
  }

  .what {
    flex: 1 1 220px;
    min-width: 0;
  }

  p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .error {
    color: var(--pwa-failed);
  }

  button {
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--nh-radius-m);
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-text);
    outline-offset: 2px;
  }
</style>
