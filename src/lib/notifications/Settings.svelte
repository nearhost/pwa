<script lang="ts">
  // What this device is notified about: whether at all, which of Nearhost's own events, and whom
  // it mutes. The rows and the muted ones show only while the person wants notifications here: they
  // choose among pushes, so without any there is nothing to choose, and the core keeps them for
  // when they are on again. Where the device can take none, it says why, in Enable's words.
  import type { PushMute } from '#lib/api/types.js';
  import { appState } from '#lib/state.svelte.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import Switch from '#lib/ui/Switch.svelte';
  import Enable from './Enable.svelte';
  import { hasRow, muteLabel, rowLabel, unmuted, withRow } from './mutes.js';
  import {
    blocked,
    changeSettings,
    hasPushSettings,
    push,
    pushEvents,
    pushSettings,
    pushWanted,
    testPush,
    tryAgain,
    turnOff,
    turnOn,
    type SettingsChange,
  } from './push.svelte.js';

  const wanted = $derived(pushWanted());
  const settings = $derived(pushSettings());
  const live = $derived(appState.connection === 'live');
  const waits = $derived(live ? undefined : 'connection-reason');
  // The bar below the header has the stopped ones' reason already.
  const error = $derived(push.state === 'stopped' ? '' : push.error);

  let turning = $state(false);
  async function turn(run: () => Promise<void>) {
    if (turning) return;
    turning = true;
    try {
      // Called in the tap itself: turning on asks for the permission before anything else.
      await run();
    } finally {
      turning = false;
    }
  }

  let testing = $state(false);
  let tested = $state('');
  async function test() {
    if (testing || !live) return;
    testing = true;
    tested = '';
    tested = await testPush();
    testing = false;
  }

  // Why a change couldn't be saved, by what it was of. The newest try of each says.
  let failed = $state<Record<string, string>>({});
  const tries: Record<string, number> = {};
  async function save(what: string, change: SettingsChange) {
    const mine = (tries[what] = (tries[what] ?? 0) + 1);
    failed[what] = '';
    try {
      await changeSettings(change);
    } catch (e) {
      if (mine !== tries[what]) return;
      failed[what] = `Couldn't save it: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  let mutedHeading = $state<HTMLElement>();
  function unmute(mute: PushMute) {
    void save('muted', (s) => unmuted(s, mute));
    // Its button goes with it.
    mutedHeading?.focus();
  }

  // Begins a line. An app's name stays as its sender wrote it.
  function lineOf(mute: PushMute) {
    const label = muteLabel(mute);
    return mute.app && !mute.all ? label : label[0].toUpperCase() + label.slice(1);
  }
</script>

<h1>Notification settings</h1>

{#if hasPushSettings()}
  <ConnectionNotice waits="changing these" />

  {#if push.state === 'loading'}
    {#if error}
      <div class="card said">
        <p class="error" role="alert">{error}</p>
        <button type="button" class="plain" aria-disabled={turning} onclick={() => turn(tryAgain)}>
          Try again
        </button>
      </div>
    {:else if live}
      <p class="quiet" role="status">Reading the settings…</p>
    {/if}
  {:else}
    <div class="card">
      <Switch
        label="Notifications on this device"
        on={wanted}
        disabled={turning}
        onchange={(on) => void turn(on ? turnOn : turnOff)}
      />
      <div class="about" role="status">
        {#if push.state === 'denied'}
          <p>{blocked}</p>
        {:else if push.state === 'stopped'}
          <p>Turn them on again above, or off here.</p>
        {/if}
        {#if error}<p class="error">{error}</p>{/if}
      </div>
      {#if error}
        <div class="actions">
          <button
            type="button"
            class="plain"
            aria-disabled={turning}
            onclick={() => turn(tryAgain)}
          >
            Try again
          </button>
        </div>
      {/if}
      {#if push.state === 'on'}
        <div class="actions">
          <button
            type="button"
            class="plain"
            aria-disabled={testing || !live}
            aria-describedby={waits}
            onclick={test}
          >
            {testing ? 'Sending…' : 'Send a test'}
          </button>
          <p class="tested" role="status">{tested}</p>
        </div>
      {/if}
    </div>

    {#if wanted && settings}
      <section aria-labelledby="push-events">
        <h2 id="push-events">From Nearhost</h2>
        <ul class="card">
          {#each pushEvents() as row (row)}
            <li>
              <Switch
                label={rowLabel(row)}
                on={hasRow(settings, row)}
                disabled={!live}
                describedby={waits}
                onchange={(on) => void save(row, (s) => withRow(s, row, on))}
              >
                {#if failed[row]}<p class="error under" role="alert">{failed[row]}</p>{/if}
              </Switch>
            </li>
          {/each}
        </ul>
      </section>

      <section aria-labelledby="push-muted">
        <h2 id="push-muted" tabindex="-1" bind:this={mutedHeading}>Muted</h2>
        {#if failed.muted}<p class="error" role="alert">{failed.muted}</p>{/if}
        {#if settings.muted.length}
          <ul class="card" data-muted>
            {#each settings.muted as mute, i (i)}
              <li class="mute">
                <span class="who">
                  <bdi>{lineOf(mute)}</bdi>
                  {#if mute.source.kind === 'token'}<span class="kind">A token</span>
                  {:else if mute.source.kind === 'machine'}<span class="kind">A machine</span>{/if}
                </span>
                <button
                  type="button"
                  class="plain"
                  aria-disabled={!live}
                  aria-describedby={waits}
                  aria-label={`Unmute ${muteLabel(mute)}`}
                  onclick={() => {
                    if (live) unmute(mute);
                  }}
                >
                  Unmute
                </button>
              </li>
            {/each}
          </ul>
          <p class="quiet">They are still listed with the others, but not pushed to this device.</p>
        {:else}
          <p class="quiet">Nothing is muted. A notification's menu can mute who sent it.</p>
        {/if}
      </section>
    {/if}
  {/if}
{:else if push.state === 'unsupported'}
  <p class="quiet">This browser can't take push notifications.</p>
{:else}
  <Enable />
{/if}

<style>
  h1 {
    margin: 0;
    font-size: 30px;
    letter-spacing: -0.02em;
  }

  h2 {
    margin: 0;
    font-family: var(--nh-font-display);
    font-size: 20px;
    font-weight: 600;
  }

  h2:focus {
    outline: none;
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 8px;
  }

  p {
    margin: 0;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .card {
    margin: 0;
    padding: 0;
    list-style: none;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  .said {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 12px 18px;
  }

  .said p {
    flex: 1 1 220px;
  }

  li + li {
    border-top: 1px solid var(--nh-line);
  }

  .about {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 0 18px;
    font-size: 14px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    padding: 8px 18px 14px;
  }

  .tested {
    flex: 1 1 200px;
    min-width: 0;
    font-size: 14px;
  }

  .error {
    color: var(--pwa-failed);
    font-size: 14px;
  }

  .under {
    padding: 0 18px 12px;
  }

  .mute {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 60px;
    padding: 8px 12px 8px 18px;
    box-sizing: border-box;
  }

  .who {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow-wrap: anywhere;
  }

  .kind {
    color: var(--nh-muted);
    font-size: 13px;
  }

  .quiet {
    color: var(--nh-muted);
  }

  .plain {
    flex: none;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: none;
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .plain[aria-disabled='true'] {
    color: var(--nh-muted);
    cursor: default;
  }

  .plain:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  @media (max-width: 599px) {
    h1 {
      font-size: 24px;
    }

    .said {
      padding: 12px 14px;
    }

    .about,
    .under {
      padding-left: 14px;
      padding-right: 14px;
    }

    .actions {
      padding: 8px 14px 14px;
    }

    .mute {
      padding: 8px 10px 8px 14px;
    }
  }
</style>
