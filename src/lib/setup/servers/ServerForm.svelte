<script lang="ts">
  // The server form, as the canvas's AddServer: Name, Host, User and Port (or a host from the SSH
  // config of the core's machine, which fills them), how to sign in, and the aside that connects
  // from that machine. The one primary action first has the aside check the connection (when
  // that is new: every add, an edit that moves the server), stopping where only the user can go on
  // (trusting a key, a password), then saves through saveOnce, so a lost answer never adds it
  // twice. Changing where it connects starts the aside over.
  import { onDestroy, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { ApiError } from '#lib/api/client.js';
  import type { Problem, ServerSetup, SSHHost, State } from '#lib/api/types.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
  import { apiClient, appState } from '#lib/state.svelte.js';
  import Segmented from '#lib/ui/Segmented.svelte';
  import ProblemNotice from '../ProblemNotice.svelte';
  import SetupPage from '../SetupPage.svelte';
  import { fieldOf, problemOf } from '../problems.js';
  import { reveal } from '../reveal.js';
  import { Unconfirmed, landedAfterLoss, saveOnce, until, untilLive } from '../save.js';
  import { splitSSHHost, sshHostOf } from '../ssh-host.js';
  import { Wait, countdown } from '../wait.svelte.js';
  import ConnectAside from './ConnectAside.svelte';
  import { Connection, type Method } from './connect.svelte.js';
  import { machineHash } from '#lib/overview/model.js';
  import { afterAdd, deviceOf, needsCheck, portOf } from './model.js';

  let { mode, initial }: { mode: 'add' | 'edit'; initial?: ServerSetup } = $props();

  const machine = $derived(appState.session?.machine || 'this machine');
  const live = $derived(appState.connection === 'live');
  const device = deviceOf(navigator.userAgent, navigator.maxTouchPoints);

  // The fields as they start, for whether anything changed: the server as the form opened on it.
  const start = untrack(() => ({
    name: initial?.name ?? '',
    host: initial?.host ?? '',
    user: initial?.user ?? '',
    port: initial?.port ? String(initial.port) : '22',
  }));
  let name = $state(start.name);
  let host = $state(start.host);
  let user = $state(start.user);
  let portText = $state(start.port);
  // The SSH config's host the fields came from, which is then the whole SSH host.
  // An edited server's SSH host that is a bare name ssh resolves to another host is one from the
  // config, kept as it is until Host, User or Port change.
  let alias: string | undefined = $state(
    untrack(() => {
      const from = initial?.sshHost;
      if (!from) return undefined;
      const parts = splitSSHHost(from);
      return !parts.user && parts.port === '' && parts.host === from && initial.host !== from
        ? from
        : undefined;
    }),
  );

  const connection = new Connection();
  const saveWait = new Wait();
  const removeWait = new Wait();
  // Called off when the form goes: a save still waiting then never moves the user on.
  const gone = new AbortController();
  onDestroy(() => {
    gone.abort();
    connection.reset();
    saveWait.stop();
    removeWait.stop();
  });

  const port = $derived(portOf(portText));
  // Where the form says the server is reached. An edit that leaves Host, User and Port alone keeps
  // the server's own SSH host, which may be a form the fields can't make (an alias, a URI).
  const placeChanged = $derived(
    host !== start.host || user !== start.user || portText !== start.port || alias !== undefined,
  );
  const sshHost = $derived(
    mode === 'edit' && initial && !placeChanged
      ? initial.sshHost
      : host.trim() && port !== undefined
        ? sshHostOf({ alias, user: user.trim(), host: host.trim(), port })
        : '',
  );
  // The connection is checked before saving: every add, and an edit that changes the SSH host,
  // unless the aside has signed in to this place already.
  const checking = $derived(needsCheck(mode, initial?.sshHost, sshHost, connection.signedIn));
  // The check is on its way to the save: running, or stopped for the user.
  const connecting = $derived(connection.following);

  // The hosts in the SSH config of the core's machine: read once the core has answered (its
  // session), and again when the connection is live if that failed.
  let hosts: SSHHost[] = $state([]);
  let hostsRead = false;
  function readHosts() {
    if (hostsRead) return;
    hostsRead = true;
    apiClient()
      .get('/v1/setup/ssh-hosts')
      .then((list) => (hosts = list.hosts ?? []))
      .catch(() => (hostsRead = false));
  }
  $effect(() => {
    if (live || appState.session) readHosts();
  });

  let saving = $state(false);
  let saved = $state(false);
  let problem: Problem | undefined = $state();
  // The last save may have happened (its answer was lost and the state couldn't be read): a
  // refusal of the next that finds it in place is the save.
  let lost = false;
  const waitLeft = $derived(saveWait.left);
  // Connect waits out a 429 of the steps it runs.
  const connectWait = $derived(connection.waitLeft('connect'));

  const dirty = $derived(
    !saved &&
      (name !== start.name ||
        host !== start.host ||
        user !== start.user ||
        portText !== start.port ||
        connection.started),
  );
  const problemField = $derived(problem ? fieldOf(problem) : undefined);
  const describedBy = $derived(live ? undefined : 'connection-reason');
  const trimmedName = $derived(name.trim());

  /** Where the server is reached changed: what the aside found is about another place. */
  function moved() {
    attempted = false;
    connection.reset();
  }

  // Cancel or another way out asks first: a check on its way to the save stops there and nothing
  // is saved; keeping the form means tapping Add again.
  function leaving() {
    attempted = false;
    connection.reset();
  }

  function typed() {
    alias = undefined;
    moved();
  }

  function choose(h: SSHHost) {
    name = h.alias;
    host = h.host;
    user = h.user;
    portText = String(h.port || 22);
    alias = h.alias;
    moved();
  }

  function setMethod(m: Method) {
    if (m === 'password') connection.usePassword();
    else connection.useKey(live);
  }

  // The primary action was tapped, and the check hasn't been given up on or moved since.
  let attempted = false;
  // A password has been asked for since the tap: a key refused after that is not offered one again.
  let askedPassword = false;

  // A key the server refuses, where a password can be used, goes to the password.
  $effect(() => {
    if (!connection.following) return;
    if (connection.asking === 'password') askedPassword = true;
    else if (connection.asking === 'password-offer' && !askedPassword) connection.usePassword();
  });
  // A check that can't go on is shown where it stopped: on a phone the aside is below the fields.
  $effect(() => {
    const failed = connection.failed;
    if (failed && attempted) {
      attempted = false;
      void reveal('[data-connect]');
    }
  });

  function submit() {
    if (blocked) return;
    if (!checking) return void save();
    attempted = true;
    askedPassword = false;
    problem = undefined;
    connection.start(sshHost, () => void save());
  }

  // The overview's group of the server a taken name belongs to.
  const takenHref = $derived(`${resolve('/')}${machineHash(trimmedName)}`);

  async function save() {
    if (saving || !live || checking || !trimmedName || waitLeft > 0) return;
    saving = true;
    problem = undefined;
    const body = { name: trimmedName, sshHost };
    const from = mode === 'edit' && initial ? initial.name : undefined;
    // Only a rename shows in the state: the new name there and the old one gone.
    const inPlace = (state: State) =>
      from !== undefined
        ? body.name !== from && !!state.servers?.[body.name] && !state.servers?.[from]
        : !!state.servers?.[body.name];
    try {
      await saveOnce(
        () =>
          from !== undefined
            ? apiClient().send('PUT', '/v1/servers/{name}', body, { name: from })
            : apiClient().send('POST', '/v1/servers', body),
        inPlace,
        apiClient(),
        () => untilLive(gone.signal),
      );
    } catch (error) {
      const found = await landedAfterLoss(error, lost, inPlace, gone.signal);
      if (gone.signal.aborted) return;
      if (!found) {
        lost = error instanceof Unconfirmed;
        problem = problemOf(error);
        if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
          saveWait.start(error.retryAfter);
        }
        saving = false;
        void reveal(fieldOf(problem) === 'name' ? '#server-name-problem' : '#server-problem');
        return;
      }
    }
    saved = true;
    const to = afterAdd(body.name, page.url.searchParams.get('then'));
    // The overview finds the server in the state the save changed: wait a little for it.
    if (to.path === '/') {
      await until(() => !!appState.state?.servers?.[body.name], 3000, gone.signal);
    }
    if (gone.signal.aborted) return;
    saving = false;
    const href = to.path === '/' ? resolve('/') + to.hash : resolve('/add/project') + to.search;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve's path, then a fragment or a query
    await goto(href, { replaceState: true });
  }

  // Removing the server, in edit mode.
  let removing = $state(false);
  let removeBusy = $state(false);
  let removeError = $state('');
  let removeButton: HTMLButtonElement | undefined = $state();
  const projects = $derived(initial?.projects ?? []);
  const renamed = $derived(mode === 'edit' && !!initial && trimmedName !== initial.name);

  const removeLeft = $derived(removeWait.left);
  const removeReason = $derived(
    !live
      ? `Can't reach ${machine} right now, so nothing can be removed.`
      : removeLeft > 0
        ? `Try again in ${countdown(removeLeft)}.`
        : '',
  );

  async function remove() {
    if (!initial || removeBusy || !live || removeLeft > 0) return;
    removeBusy = true;
    removeError = '';
    const target = initial.name;
    try {
      await saveOnce(
        () => apiClient().send('DELETE', '/v1/servers/{name}', undefined, { name: target }),
        (state) => !state.servers?.[target],
        apiClient(),
        () => untilLive(gone.signal),
      );
      if (gone.signal.aborted) return;
      saved = true;
      removing = false;
      await goto(resolve('/'), { replaceState: true });
    } catch (error) {
      const p = problemOf(error);
      removeError = [p.title, p.detail].filter(Boolean).join(': ');
      if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
        removeWait.start(error.retryAfter);
      }
    } finally {
      removeBusy = false;
    }
  }

  // Cancel goes back where the form came from: the project form, when it was opened from there.
  const cancelHref = $derived.by(() => {
    if (page.url.searchParams.get('then') !== 'project') return resolve('/');
    const query = [...page.url.searchParams]
      .filter(([key]) => key !== 'then')
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join('&');
    return resolve('/add/project') + (query ? `?${query}` : '');
  });

  const blocked = $derived(
    !live ||
      !trimmedName ||
      !sshHost ||
      waitLeft > 0 ||
      (checking && connectWait > 0) ||
      connecting ||
      saving,
  );
  const primary = $derived({
    label: connecting
      ? 'Connecting…'
      : saving
        ? mode === 'edit'
          ? 'Saving…'
          : 'Adding…'
        : mode === 'edit'
          ? 'Save'
          : trimmedName
            ? `Add ${trimmedName}`
            : 'Add a server',
    disabled: blocked,
    busy: saving || connecting,
    onclick: submit,
  });
</script>

{#snippet aside()}
  <ConnectAside {connection} {machine} {host} {user} {live} />
{/snippet}

{#snippet wait()}
  {#if waitLeft > 0}<p class="wait" role="status">Try again in {countdown(waitLeft)}.</p>{/if}
{/snippet}

<SetupPage
  title={mode === 'edit' && initial ? `Edit ${initial.name}` : 'Add a server'}
  {cancelHref}
  {primary}
  {dirty}
  onleave={leaving}
  {aside}
>
  <form class="fields" onsubmit={(e) => e.preventDefault()} novalidate>
    <p class="intro">
      {machine} connects to the server over SSH and serves its projects here. Nothing is installed on
      this {device}.
    </p>

    <ConnectionNotice waits="connecting and adding" />

    {#if problem && problemField !== 'name'}
      <div id="server-problem" class="shown" tabindex="-1">
        <ProblemNotice {problem} />
        {@render wait()}
      </div>
    {/if}

    {#if hosts.length > 0}
      <div class="config" role="group" aria-labelledby="config-label">
        <p id="config-label" class="label">From the SSH config on {machine}</p>
        <div class="hosts">
          {#each hosts as h (h.alias)}
            <button
              type="button"
              class="host"
              aria-pressed={alias === h.alias}
              onclick={() => choose(h)}
            >
              <span class="alias">{h.alias}</span>
              <span class="where">
                {h.user ? `${h.user}@` : ''}{h.host}{h.port && h.port !== 22 ? `:${h.port}` : ''}
              </span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    {#if mode === 'edit' && alias}
      <p class="hint">From the SSH config: <code>{alias}</code></p>
    {/if}

    <div class="grid">
      <div class="field">
        <label for="server-name">Name</label>
        <input
          id="server-name"
          bind:value={name}
          oninput={() => {
            if (problemField === 'name') problem = undefined;
          }}
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          aria-invalid={problemField === 'name' || undefined}
          aria-describedby={problemField === 'name' ? 'server-name-problem' : undefined}
        />
        {#if renamed && projects.length > 0}
          <p class="hint">
            {#if projects.length === 1}Its project moves with it.{:else}Its {projects.length} projects
              move with it.{/if}
          </p>
        {/if}
        {#if problem && problemField === 'name'}
          <div id="server-name-problem" class="shown" tabindex="-1">
            {#if mode === 'add' && problem.code === 'setup.name-taken' && appState.state?.servers?.[trimmedName]}
              <ProblemNotice {problem} field="name">
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve's path, then a fragment -->
                {#snippet title()}<a class="taken-link" href={takenHref}>{trimmedName}</a> is already
                  added.{/snippet}
              </ProblemNotice>
            {:else}
              <ProblemNotice {problem} field="name" />
            {/if}
            {@render wait()}
          </div>
        {/if}
      </div>
      <div class="field">
        <label for="server-host">Host</label>
        <input
          id="server-host"
          class="mono"
          bind:value={host}
          oninput={typed}
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
        />
      </div>
      <div class="field">
        <label for="server-user">User</label>
        <input
          id="server-user"
          class="mono"
          bind:value={user}
          oninput={typed}
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
        />
      </div>
      <div class="field">
        <label for="server-port">Port</label>
        <input
          id="server-port"
          class="mono"
          inputmode="numeric"
          bind:value={portText}
          oninput={typed}
          autocomplete="off"
          aria-invalid={port === undefined || undefined}
          aria-describedby={port === undefined ? 'server-port-problem' : undefined}
        />
        {#if port === undefined}
          <p class="hint bad" id="server-port-problem">A port is a number from 1 to 65535.</p>
        {/if}
      </div>
    </div>

    <div class="method">
      <p class="label" id="method-label">Sign in with</p>
      <Segmented
        labelledby="method-label"
        fill
        options={[
          { id: 'key', label: `A key on ${machine}` },
          { id: 'password', label: 'Password', disabled: !connection.passwordAllowed },
        ]}
        value={connection.method}
        onchange={setMethod}
      />
      {#if !connection.passwordAllowed}
        <p class="hint">Password needs a direct connection</p>
      {/if}
    </div>

    {#if mode === 'add' && trimmedName}
      <p class="hint">
        Once it's added, agents working on {trimmedName} can ask to add projects with
        <code>/nearhost add</code>.
      </p>
    {/if}

    {#if mode === 'edit' && initial}
      <div class="remove">
        <button
          type="button"
          class="danger"
          bind:this={removeButton}
          disabled={!live}
          aria-describedby={describedBy}
          onclick={() => {
            removeError = '';
            removing = true;
          }}
        >
          Remove {initial.name}
        </button>
      </div>
    {/if}
  </form>
</SetupPage>

{#if mode === 'edit' && initial}
  <ConfirmDialog
    open={removing}
    title={`Remove ${initial.name}?`}
    confirmLabel="Remove"
    busyLabel="Removing…"
    cancelLabel="Keep it"
    busy={removeBusy}
    error={[removeError, removeReason].filter(Boolean).join(' ')}
    confirmDisabled={!live || removeLeft > 0}
    onconfirm={remove}
    oncancel={() => {
      removing = false;
      removeButton?.focus();
    }}
  >
    {#if projects.length > 0}
      Nearhost stops serving its projects and forgets them: {projects.join(', ')}.
    {:else}
      It has no projects.
    {/if}
  </ConfirmDialog>
{/if}

<style>
  .taken-link {
    color: inherit;
    text-decoration: underline;
  }

  .fields {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .intro {
    margin: 0;
    color: var(--nh-muted);
    line-height: 1.5;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  label,
  .label {
    margin: 0;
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

  .config,
  .method {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .hosts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .host {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    min-height: 44px;
    padding: 6px 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition:
      transform 150ms ease-out,
      border-color 150ms ease-out;
  }

  .host[aria-pressed='true'] {
    border-color: var(--nh-accent);
  }

  .alias {
    font-weight: 600;
  }

  .where {
    color: var(--nh-muted);
    font-family: var(--nh-font-mono);
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .remove {
    margin-top: 12px;
    padding-top: 18px;
    border-top: 1px solid var(--nh-line);
  }

  .danger {
    min-height: 44px;
    padding: 0 18px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--pwa-failed);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: transform 150ms ease-out;
  }

  .danger:active:not(:disabled) {
    transform: scale(0.96);
  }

  .danger:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .danger:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .host:active {
    transform: scale(0.96);
  }

  .host:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .shown:focus {
    outline: none;
  }

  .hint,
  .wait {
    margin: 0;
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
  }

  .wait {
    margin-top: 6px;
    color: var(--pwa-warn-body);
  }

  .bad {
    color: var(--pwa-failed);
  }

  code {
    font-family: var(--nh-font-mono);
    color: var(--nh-text);
  }

  @media (max-width: 599px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
