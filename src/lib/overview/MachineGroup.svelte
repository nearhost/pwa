<script lang="ts">
  import { untrack } from 'svelte';
  // The projects of one machine: this machine first, then each server it reaches over SSH.
  import { resolve } from '$app/paths';
  import ProjectCard from './ProjectCard.svelte';
  import { connectServer, serverActions, serverError } from './actions.svelte.js';
  import { machineId, type MachineGroup } from './model.js';

  let {
    group,
    machine,
    serverStatus,
    serverMessage,
    networked,
    live,
  }: {
    group: MachineGroup;
    machine: string;
    serverStatus?: string;
    serverMessage?: string;
    networked: boolean;
    live: boolean;
  } = $props();

  const headingId = $derived(`machine-${group.key || 'local'}-heading`);
  const about = $derived(
    group.local
      ? `this machine · ${group.running} running`
      : `reached from ${machine} over SSH${serverStatus && serverStatus !== 'connected' ? ` · ${serverStatus}` : ''}`,
  );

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
  <div class="head">
    <h2 id={headingId} tabindex="-1" bind:this={heading}>{group.name}</h2>
    <span class="about">{about}</span>
    {#if !group.local}
      <a class="edit" href={resolve('/servers/[name]/edit', { name: group.key })}>
        Edit<span class="visually-hidden"> {group.name}</span>
      </a>
    {/if}
  </div>
  {#if !group.local && serverStatus !== 'connected' && serverMessage}
    <p class="message">{serverMessage}</p>
  {/if}
  {#if connectable}
    <div class="connect">
      <button
        type="button"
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
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </div>
  {/if}
  {#if !group.local && group.projects.length === 0}
    <div class="none">
      <p>No projects on {group.name} yet.</p>
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is the path; the query names the server -->
      <a class="add" href={addProject}>
        Add project<span class="visually-hidden"> on {group.name}</span>
      </a>
    </div>
  {/if}
  <div class="projects">
    {#each group.projects as project (project.name)}
      <div class="item"><ProjectCard {project} {networked} {live} /></div>
    {/each}
  </div>
</section>

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: 10px;
    scroll-margin-top: calc(var(--pwa-band) + 80px);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
  }

  h2 {
    margin: 0;
    color: var(--nh-text);
    font-family: var(--nh-font-display);
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .about {
    color: var(--nh-muted);
    font-size: 14px;
  }

  .edit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    min-width: 44px;
    margin-block: -12px;
    padding: 0 6px;
    color: var(--nh-accent);
    font-size: 14px;
    font-weight: 600;
  }

  .edit:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .message,
  .none p {
    margin: 0;
    color: var(--nh-muted);
    font-size: 14px;
  }

  .error {
    margin: 0;
    color: var(--pwa-failed);
    font-size: 14px;
  }

  .connect,
  .none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }

  .connect button,
  .add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    transition: transform 150ms ease-out;
  }

  .connect button:active,
  .add:active {
    transform: scale(0.96);
  }

  .connect button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .connect button:focus-visible,
  .add:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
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
      margin: 4px 4px 0;
    }

    h2 {
      font-family: var(--nh-font-body);
      font-size: 14px;
      font-weight: 500;
      color: var(--nh-muted);
      letter-spacing: 0;
    }

    .about {
      font-size: 13px;
    }

    .message,
    .connect,
    .none {
      margin-inline: 4px;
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
