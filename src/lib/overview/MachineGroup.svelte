<script lang="ts">
  import { untrack } from 'svelte';
  // The projects of one machine: this machine first, then each server it reaches over SSH.
  import { resolve } from '$app/paths';
  import ProjectCard from './ProjectCard.svelte';
  import { connectServer, serverActions, serverError } from './actions.svelte.js';
  import { machineId, type MachineGroup } from './model.js';

  let {
    group,
    serverStatus,
    serverMessage,
    agentNotice,
    networked,
    live,
  }: {
    group: MachineGroup;
    machine: string;
    serverStatus?: string;
    serverMessage?: string;
    agentNotice?: string;
    networked: boolean;
    live: boolean;
  } = $props();

  const headingId = $derived(`machine-${group.key || 'local'}-heading`);
  // The connection as the mark's dot shows it: this machine and a connected server are up, an
  // attempt under way is starting, refused logins failed, and a server not connected is hollow.
  const link = $derived(
    group.local || serverStatus === 'connected'
      ? 'up'
      : serverStatus === 'connecting' || serverStatus === 'reconnecting'
        ? 'trying'
        : serverStatus === 'auth failed'
          ? 'failed'
          : 'down',
  );
  // The connection in words, after "over SSH"; a connected server needs none.
  const linkWord = $derived(serverStatus && serverStatus !== 'connected' ? serverStatus : '');

  // A server that is not connected can be connected: Connect when it was disconnected on purpose
  // or never connected, Reconnect for any other state (not while an attempt is under way).
  const connectable = $derived(
    !group.local &&
      serverStatus !== 'connected' &&
      serverStatus !== 'connecting' &&
      // Reconnecting with a message is a failed try waiting to retry: it can be retried now.
      (serverStatus !== 'reconnecting' || !!serverMessage),
  );
  const action = $derived(serverStatus === 'disconnected' ? 'connect' : 'reconnect');
  let heading: HTMLElement | undefined;
  let connectButton = $state<HTMLButtonElement>();
  // When the button goes while it has focus (the status moved on), focus goes to the heading.
  let hadFocus = false;
  $effect.pre(() => {
    void connectable;
    const button = untrack(() => connectButton);
    hadFocus = !!button && document.activeElement === button;
  });
  $effect(() => {
    if (!connectable && hadFocus) heading?.focus();
    hadFocus = false;
  });
  const busy = $derived(!!serverActions.pending[group.key]);
  const error = $derived(serverError(group.key, serverStatus));
  const addProject = $derived(`${resolve('/add/project')}?server=${encodeURIComponent(group.key)}`);
</script>

<section class="group" id={machineId(group.key)} aria-labelledby={headingId}>
  <div class="head" class:has-connect={connectable} data-link={link}>
    <!-- The brand's prompt mark, its dot the machine's connection. -->
    <svg class="mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M13 17l15 15-15 15" />
      <circle cx="46" cy="44" r="7.5" />
    </svg>
    <div class="names">
      <h2 id={headingId} tabindex="-1" bind:this={heading}>{group.name}</h2>
      <p class="about">
        {#if group.local}this machine, {group.running} running{:else}over SSH{#if linkWord}, <span
              class="link-word"
            >
              {linkWord}
            </span>{/if}{/if}
      </p>
    </div>
    <div class="tools">
      {#if connectable}
        <button
          type="button"
          class="connect"
          bind:this={connectButton}
          aria-busy={busy}
          aria-describedby={live ? undefined : 'connection-reason'}
          disabled={!live || busy}
          onclick={() => connectServer(group.key, action, serverStatus)}
        >
          {action === 'connect' ? 'Connect' : 'Reconnect'}<span class="visually-hidden">
            {group.name}
          </span>
        </button>
      {/if}
      {#if !group.local}
        <a class="edit" href={resolve('/servers/[name]/edit', { name: group.key })}>
          Edit<span class="visually-hidden"> {group.name}</span>
        </a>
      {/if}
    </div>
  </div>
  {#if !group.local && serverStatus !== 'connected' && serverMessage}
    <p class="notice" data-tone="failed">{serverMessage}</p>
  {:else if !group.local && serverStatus === 'connected' && agentNotice}
    <p class="notice" data-tone="warn">{agentNotice}</p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if !group.local && group.projects.length === 0}
    <div class="none">
      <p>No projects yet.</p>
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is the path; the query names the server -->
      <a class="add" href={addProject}>
        Add project<span class="visually-hidden"> on {group.name}</span>
      </a>
    </div>
  {:else}
    <div class="projects">
      {#each group.projects as project (project.name)}
        <div class="item"><ProjectCard {project} {networked} {live} /></div>
      {/each}
    </div>
  {/if}
</section>

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: 12px;
    scroll-margin-top: calc(var(--pwa-band) + 80px);
  }

  /* The mark, the name over how it is reached, and the server's actions at the end. */
  .head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 10px;
  }

  .mark {
    width: 26px;
    height: 26px;
    align-self: start;
    margin-top: 1px;
  }

  .mark path {
    fill: none;
    stroke: var(--nh-faint);
    stroke-width: 8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .mark circle {
    fill: var(--pwa-running);
    transition: fill 200ms ease-out;
  }

  [data-link='trying'] .mark circle {
    fill: var(--pwa-starting);
  }

  [data-link='failed'] .mark circle {
    fill: var(--pwa-failed);
  }

  [data-link='down'] .mark circle {
    fill: none;
    stroke: var(--nh-muted);
    stroke-width: 5.5;
  }

  .names {
    min-width: 0;
  }

  h2 {
    margin: 0;
    color: var(--nh-text);
    font-family: var(--nh-font-display);
    font-size: 20px;
    font-weight: 600;
    line-height: 1.25;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .about {
    margin: 2px 0 0;
    color: var(--nh-muted);
    font-size: 14px;
  }

  [data-link='trying'] .link-word {
    color: var(--pwa-starting);
  }

  [data-link='failed'] .link-word {
    color: var(--pwa-failed);
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .connect {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: transform 150ms ease-out;
  }

  .connect:active {
    transform: scale(0.96);
  }

  .connect:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .edit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    min-width: 44px;
    padding: 0 8px;
    color: var(--nh-accent);
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
  }

  .connect:focus-visible,
  .edit:focus-visible,
  .add:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  /* Why a server is not connected, or what its connection can't do. */
  .notice {
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--nh-radius-m);
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  .notice[data-tone='failed'] {
    border: 1px solid var(--pwa-failed-line);
    color: var(--pwa-failed);
  }

  .notice[data-tone='warn'] {
    border: 1px solid var(--pwa-warn-line);
    background: var(--pwa-warn-bg);
    color: var(--pwa-warn-body);
  }

  .error {
    margin: 0;
    color: var(--pwa-failed);
    font-size: 14px;
  }

  /* A server with nothing on it yet: one quiet line, with the way to add the first. */
  .none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 12px;
    min-height: 56px;
    padding: 4px 6px 4px 16px;
    border: 1px dashed var(--nh-line);
    border-radius: var(--nh-radius-l);
  }

  .none p {
    margin: 0;
    color: var(--nh-muted);
    font-size: 14px;
  }

  .add {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0 10px;
    color: var(--nh-accent);
    font-weight: 600;
    text-decoration: none;
  }

  .item {
    display: grid;
  }

  .projects {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
    gap: 12px;
  }

  @media (max-width: 599px) {
    .head {
      padding-inline: 2px;
    }

    .mark {
      width: 22px;
      height: 22px;
      margin-top: 0;
    }

    h2 {
      font-size: 18px;
    }

    .about {
      font-size: 13px;
    }

    /* Connect or Reconnect beside a long name would squeeze it: the buttons go under the name. */
    .has-connect .tools {
      grid-column: 2 / -1;
      margin: 8px 0 0 -2px;
    }

    .projects {
      display: flex;
      flex-direction: column;
      gap: 0;
      border-radius: var(--nh-radius-l);
      background: var(--nh-surface);
      box-shadow: var(--pwa-card);
      overflow: hidden;
    }

    .item + .item {
      border-top: 1px solid var(--nh-line);
    }
  }
</style>
