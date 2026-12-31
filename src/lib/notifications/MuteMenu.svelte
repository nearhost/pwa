<script lang="ts">
  // The menu of one notification: to mute its app there or everything from there, or to undo that;
  // for one of Nearhost's own events, its switch. There is no button where there is nothing to
  // offer, and none while this device isn't to be notified, as muting is of its pushes.
  import { tick } from 'svelte';
  import { appState } from '#lib/state.svelte.js';
  import Icon from '#lib/ui/Icon.svelte';
  import type { Shown } from './model.js';
  import { hasRow, leftOut, muteChoices, rowChoice, type MuteChoice } from './mutes.js';
  import Parts from './Parts.svelte';
  import { sayDone } from './done.svelte.js';
  import { textOf } from './payload.js';
  import {
    changeSettings,
    hasPushSettings,
    pushEvents,
    pushSettings,
    pushWanted,
  } from './push.svelte.js';

  let {
    n,
    error = $bindable(),
  }: {
    n: Shown;
    /** Why the last change couldn't be saved (failureText). */
    error?: unknown;
  } = $props();

  const uid = $props.id();
  const settings = $derived(pushSettings());
  const row = $derived(n.source.kind === 'nearhost' ? n.event : undefined);
  const items = $derived.by((): MuteChoice[] => {
    if (!settings || !pushWanted() || !hasPushSettings()) return [];
    if (!row) return muteChoices(settings, n);
    return pushEvents().includes(row) ? [rowChoice(row, hasRow(settings, row))] : [];
  });
  const mark = $derived(leftOut(settings, n));
  const live = $derived(appState.connection === 'live');
  const machine = $derived(appState.session?.machine || 'this machine');

  let open = $state(false);
  // Above the button, where there is no room below it.
  let up = $state(false);
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();

  const choices = () => [...(menu?.querySelectorAll<HTMLElement>('button') ?? [])];

  async function show() {
    // It could lie over the menu.
    sayDone(undefined);
    open = true;
    up = false;
    await tick();
    if (!menu || !button) return;
    const { top, bottom } = button.getBoundingClientRect();
    // The sections' bar and the home indicator are at the foot of a phone.
    const below = innerHeight - 100 - bottom;
    up = menu.offsetHeight > below && top - 160 > below;
    await tick();
    choices()[0]?.focus();
  }

  function hide(focus = true) {
    open = false;
    if (focus) button?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Tab') return hide();
    const all = choices();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (to === undefined && event.key !== 'Escape') return;
    event.preventDefault();
    if (to === undefined) hide();
    else all[to]?.focus();
  }

  // Safari focuses no button that is tapped, so where the focus goes says nothing of a tap outside.
  function onpointerdown(event: PointerEvent) {
    if (open && event.target instanceof Node && !root?.contains(event.target)) hide(false);
  }

  // The newest try's failure is the one to tell.
  let tries = 0;
  async function choose({ change, done }: MuteChoice) {
    if (!live) return;
    const mine = ++tries;
    error = undefined;
    sayDone(undefined);
    hide();
    try {
      const isThere = await changeSettings(change);
      if (isThere && mine === tries && done) sayDone(done);
    } catch (e) {
      if (mine === tries) error = e;
    }
  }
</script>

<svelte:document {onpointerdown} />

{#if items.length}
  <div class="menu" bind:this={root}>
    <button
      type="button"
      class="more"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? `${uid}-menu` : undefined}
      aria-label={`Options for ${n.title}${mark && `, ${mark.toLowerCase()}`}`}
      bind:this={button}
      onclick={() => (open ? hide() : void show())}
    >
      <Icon name="more" size={20} stroke={2.5} />
    </button>
    {#if open}
      <div class="list" class:up>
        {#if row}<p id={`${uid}-about`}>Notify this device about</p>{/if}
        <div
          role="menu"
          tabindex="-1"
          {onkeydown}
          id={`${uid}-menu`}
          aria-label={row ? undefined : `Options for ${n.title}`}
          aria-labelledby={row ? `${uid}-about` : undefined}
          bind:this={menu}
        >
          {#each items as item (textOf(item.parts))}
            <button
              type="button"
              role={row ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={row ? !mark : undefined}
              aria-disabled={!live}
              aria-describedby={live ? undefined : `${uid}-waits`}
              tabindex="-1"
              onclick={() => choose(item)}
            >
              <span><Parts parts={item.parts} /></span>
              {#if row && !mark}<Icon name="check" size={18} stroke={2} />{/if}
            </button>
          {/each}
        </div>
        {#if !live}<p id={`${uid}-waits`}>This waits until {machine} answers.</p>{/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .menu {
    position: relative;
    flex: none;
  }

  .more {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: var(--nh-radius-m);
    background: none;
    color: var(--nh-muted);
    cursor: pointer;
  }

  .more:hover,
  .more[aria-expanded='true'] {
    background: var(--nh-raised);
    color: var(--nh-text);
  }

  .list {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 1;
    box-sizing: border-box;
    width: max-content;
    max-width: min(320px, calc(100vw - 72px));
    padding: 4px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: 0 12px 32px oklch(0 0 0 / 0.3);
  }

  .list.up {
    top: auto;
    bottom: calc(100% + 4px);
  }

  [role='menu'] button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: 44px;
    padding: 8px 12px;
    border: 0;
    border-radius: var(--nh-radius-m);
    background: none;
    color: var(--nh-text);
    font: inherit;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  [role='menu'] button:hover:not([aria-disabled='true']) {
    background: var(--nh-raised);
  }

  [role='menu'] button[aria-disabled='true'] {
    color: var(--nh-muted);
    cursor: default;
  }

  p {
    margin: 0;
    padding: 6px 12px 8px;
    color: var(--nh-muted);
    font-size: 13px;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
  }
</style>
