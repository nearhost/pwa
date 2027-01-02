<script lang="ts">
  // Offers to turn notifications on for this device, or says what is in the way: an iOS browser
  // tab, or a block in the device's settings; and, but for the overview, a core that serves no
  // network, a browser that isn't paired, or that they come through the core this one is linked
  // with, where they can be turned on here too. It shows nothing where there is nothing to do or to
  // say, nor until the core has given the key a tap needs, so there is no button to tap too early.
  // Stopped ones have their own bar (StoppedBar). With `once` it is the overview's one offer: Not
  // now, or turning them on, ends it on this device for good.
  import { tick } from 'svelte';
  import { dismissals } from '#lib/dismissals.svelte.js';
  import { notificationsOffered, setNotificationsOffered } from '#lib/settings.js';
  import { appState } from '#lib/state.svelte.js';
  import { blocked, canTurnOn, declinePush, push, pushThrough, turnOn } from './push.svelte.js';

  let {
    once = false,
    onclose,
  }: {
    once?: boolean;
    /** Called once the person's tap has taken this away, to move focus on. */
    onclose?: () => void;
  } = $props();

  let turning = $state(false);
  let what = $state<HTMLElement>();
  const uid = $props.id();

  const machine = $derived(appState.session?.machine || 'This machine');

  const through = $derived(pushThrough());
  const here = $derived(push.state === 'through' && canTurnOn());

  const offered = $derived.by(() => {
    void dismissals.version;
    return once && notificationsOffered();
  });
  const shown = $derived(
    !offered &&
      (push.state === 'off' ||
        push.state === 'denied' ||
        push.state === 'needs-home-screen' ||
        (!once && ['not-networked', 'not-paired', 'through'].includes(push.state))),
  );

  async function enable() {
    if (turning) return;
    turning = true;
    const before = push.state;
    // As it is now: in the settings, turning them on takes all of this away.
    const close = onclose;
    try {
      // Called in the tap itself: it asks for the permission before anything else.
      await turnOn();
    } finally {
      turning = false;
    }
    await tick();
    // Unless the person has gone on to something else meanwhile.
    if (document.activeElement !== document.body) return;
    if (!what) close?.();
    // The button has gone, and what is said in its place is the answer to the tap.
    else if (push.state !== before) what.focus();
  }

  function dismiss() {
    setNotificationsOffered();
    void declinePush();
    onclose?.();
  }
</script>

{#if shown}
  <div class="enable" data-enable-notifications>
    <div class="what" role="status" tabindex="-1" bind:this={what}>
      {#if push.state === 'needs-home-screen'}
        <p>
          To get notifications here, add Nearhost to your Home Screen: tap Share, then Add to Home
          Screen. Then open it from there.
        </p>
      {:else if push.state === 'denied'}
        <p>{blocked}</p>
      {:else if push.state === 'not-networked'}
        <p>
          <bdi>{machine}</bdi> doesn't serve the network, so it can't notify your devices. Turn networked
          mode on in its config to get these on a phone or tablet.
        </p>
      {:else if push.state === 'not-paired'}
        <p>
          Only a paired device can be notified, and this browser isn't one. You can read them here.
        </p>
      {:else if push.state === 'through'}
        <p>
          Notifications come through Nearhost on
          {#if through}<bdi>{through}</bdi>{:else}the linked machine{/if}.
        </p>
        {#if here}
          <p class="hint" id="{uid}-twice">
            Do this only on a device that doesn't have
            {#if through}<bdi>{through}</bdi>{:else}that machine{/if}'s app, or each one comes
            twice.
          </p>
        {/if}
        {#if push.error && !turning}<p class="error">{push.error}</p>{/if}
      {:else}
        <p>Get notified when something needs you.</p>
        {#if push.error && !turning}<p class="error">{push.error}</p>{/if}
      {/if}
    </div>
    <div class="actions">
      {#if push.state === 'off'}
        <button type="button" class="on" aria-disabled={turning} onclick={enable}>
          {turning ? 'Turning on…' : 'Enable notifications'}
        </button>
      {:else if here}
        <button
          type="button"
          class="on"
          aria-disabled={turning}
          aria-describedby="{uid}-twice"
          onclick={enable}
        >
          {turning ? 'Turning on…' : 'Turn on here too'}
        </button>
      {/if}
      {#if once}
        <button type="button" class="later" onclick={dismiss}>Not now</button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .enable {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 12px 12px 12px 18px;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    border: 1px solid var(--nh-line);
  }

  .what {
    flex: 1 1 260px;
    min-width: 0;
  }

  p {
    margin: 0;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .hint {
    margin-top: 2px;
    color: var(--nh-muted);
    font-size: 14px;
  }

  .error {
    color: var(--pwa-failed);
    font-size: 14px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .actions:empty {
    display: none;
  }

  button {
    min-height: 44px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--nh-radius-m);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .on {
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  .on[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }

  .later {
    background: none;
    color: var(--nh-muted);
  }

  .what:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  @media (max-width: 599px) {
    .enable {
      padding: 12px 14px;
    }
  }
</style>
