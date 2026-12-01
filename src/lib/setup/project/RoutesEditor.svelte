<script lang="ts">
  // The routes of the folder, edited in place of the list: each route's role as a segmented
  // "Web" | "On {machine} only" | "Ignore", and a web route's hosts as removable chips with an
  // input to add one (Enter adds). Whether the names clash is the save's to say, at the editor.
  // A folder with no ports gets a Port input that makes the one web route.
  import type { SetupRoute } from '#lib/api/types.js';
  import Segmented from '#lib/ui/Segmented.svelte';
  import { type Aside, dropHost, portOf, webRoute, withHost, withRole } from './model.js';

  let {
    routes,
    aside,
    machine,
    folder,
    empty = false,
    alias = '',
    onchange,
    ondone,
  }: {
    routes: SetupRoute[];
    /** Hosts of routes made other than web, to give back when made web again. */
    aside: Aside;
    machine: string;
    /** The folder, as it is shown. */
    folder: string;
    /** The folder has no ports: ask for the web one. */
    empty?: boolean;
    /** The project's address, which a host of its own is never given back as. */
    alias?: string;
    onchange: (routes: SetupRoute[], aside: Aside) => void;
    ondone?: () => void;
  } = $props();

  let portText = $state('');
  const typed = $derived(portText.trim() !== '');
  const portBad = $derived(typed && portOf(portText) === undefined);
  // What is typed to add, and why a host or a removal was refused, by the route's port.
  let hostTexts: Record<number, string> = $state({});
  let hostProblems: Record<number, string> = $state({});
  const roles = $derived([
    { id: 'web' as const, label: 'Web' },
    { id: 'loopback' as const, label: `On ${machine} only` },
    { id: 'ignore' as const, label: 'Ignore' },
  ]);

  function port(text: string) {
    portText = text;
    const p = portOf(text);
    onchange(p === undefined ? [] : [webRoute(p)], {});
  }

  function addHost(i: number) {
    const port = routes[i].port;
    const text = hostTexts[port] ?? '';
    if (!text.trim()) return;
    const next = withHost(routes, i, text, alias);
    if (next === routes) {
      // Served already, here or on another route: keep what was typed and say so.
      hostProblems[port] = 'Already used.';
      return;
    }
    hostProblems[port] = '';
    onchange(next, aside);
    hostTexts[port] = '';
  }

  function removeHost(i: number, host: string) {
    const done = dropHost(routes, i, host);
    hostProblems[routes[i].port] = done.refused ?? '';
    if (!done.refused) onchange(done.routes, aside);
  }
</script>

{#if empty}
  <div class="empty">
    <p class="none">No ports found in {folder}.</p>
    <label for="web-port">Port</label>
    <input
      id="web-port"
      class="mono"
      inputmode="numeric"
      autocomplete="off"
      enterkeyhint="done"
      value={portText}
      oninput={(event) => port(event.currentTarget.value)}
      aria-invalid={portBad ? true : undefined}
      aria-describedby={portBad ? 'web-port-problem' : 'web-port-hint'}
    />
    {#if portBad}
      <p class="bad" id="web-port-problem" role="alert">A port is a number from 1 to 65535.</p>
    {:else}
      <p class="hint" id="web-port-hint">The port the project's web server listens on.</p>
    {/if}
  </div>
{:else}
  <div class="editor" aria-label="Edit routes" role="group">
    <ul>
      {#each routes as route, i (route.port)}
        <li>
          <div class="top">
            <span class="portno">:{route.port}</span>
            {#if route.label}<span class="name">{route.label}</span>{/if}
          </div>
          <div class="roles">
            <Segmented
              label={`Port ${route.port}`}
              fill
              options={roles}
              value={route.role}
              onchange={(role) => {
                const next = withRole(routes, aside, i, role, alias);
                onchange(next.routes, next.aside);
              }}
            />
          </div>
          {#if route.role === 'web'}
            {#if (route.hosts ?? []).length > 0}
              <ul class="chips" aria-label={`Hosts of port ${route.port}`}>
                {#each route.hosts ?? [] as host (host)}
                  <li class="chip">
                    <span>{host}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${host}`}
                      onclick={() => removeHost(i, host)}
                    >
                      ×
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
            <input
              class="mono"
              placeholder="Add a host"
              aria-label={`Add a host, port ${route.port}`}
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              enterkeyhint="done"
              aria-invalid={hostProblems[route.port] ? true : undefined}
              aria-describedby={hostProblems[route.port] ? `host-problem-${route.port}` : undefined}
              bind:value={hostTexts[route.port]}
              oninput={() => (hostProblems[route.port] = '')}
              onkeydown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                addHost(i);
              }}
            />
            {#if hostProblems[route.port]}
              <p class="bad" id={`host-problem-${route.port}`} role="alert">
                {hostProblems[route.port]}
              </p>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
    {#if ondone}<button type="button" class="done" onclick={ondone}>Done</button>{/if}
  </div>
{/if}

<style>
  p {
    margin: 0;
  }

  .empty,
  .editor {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px 18px;
  }

  .none {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  label {
    font-weight: 600;
  }

  input {
    height: 48px;
    padding: 0 14px;
    border-radius: var(--nh-radius-m);
    border: 1px solid var(--nh-line);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    min-width: 0;
  }

  input.mono {
    font-family: var(--nh-font-mono);
    font-size: 14px;
  }

  input:focus-visible {
    outline: none;
    border-color: var(--nh-accent);
  }

  input[aria-invalid='true'] {
    border: 1.5px solid var(--pwa-failed);
  }

  .hint {
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
  }

  .bad {
    color: var(--pwa-failed);
    font-size: 14px;
    font-weight: 600;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .editor > ul {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .editor > ul > li {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .top {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }

  .portno {
    font-family: var(--nh-font-mono);
    font-weight: 600;
  }

  .name {
    color: var(--nh-muted);
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  .roles {
    display: flex;
    --segment-height: 44px;
  }

  .roles :global(.segmented) {
    flex: 1;
    flex-wrap: wrap;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding-left: 12px;
    border-radius: 999px;
    border: 1px solid var(--nh-line);
    background: var(--nh-raised);
    font-family: var(--nh-font-mono);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .chip button {
    width: 44px;
    height: 44px;
    border: 0;
    border-radius: 999px;
    background: none;
    color: var(--nh-muted);
    font-size: 20px;
    cursor: pointer;
  }

  .chip button:focus-visible,
  .done:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .done {
    align-self: flex-start;
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
</style>
