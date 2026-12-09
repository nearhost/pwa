<script lang="ts">
  // The project form, as the canvas's AddProject: the machine, the folder (with suggestions), and
  // the name and address the core worked out from the folder, beside what Nearhost found there.
  // Adding goes through saveOnce, so a lost answer never adds it twice; a .nearhostrc that asks
  // for something new since the folder was looked at is shown for approval, and added only on the
  // user's next tap. Tasks after this one add route editing, edit mode and proposals.
  import { onDestroy, onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { ApiError } from '#lib/api/client.js';
  import type {
    ApprovalItem,
    Message,
    Problem,
    ProjectSetup,
    SetupRoute,
    State,
  } from '#lib/api/types.js';
  import type { Proposal } from '#lib/approvals/model.js';
  import { displayPath, storedPath } from '#lib/paths.js';
  import { addressDomain } from '#lib/overview/model.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import { apiClient, appState, followEnvelopes } from '#lib/state.svelte.js';
  import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
  import Segmented from '#lib/ui/Segmented.svelte';
  import ProblemNotice from '../ProblemNotice.svelte';
  import SetupPage from '../SetupPage.svelte';
  import { fieldOf, problemOf } from '../problems.js';
  import { reveal } from '../reveal.js';
  import { Unconfirmed, landedAfterLoss, saveOnce, until, untilLive } from '../save.js';
  import { Wait, countdown } from '../wait.svelte.js';
  import { DraftState, NamesCheck } from './draft.svelte.js';
  import { FolderList } from './folders.svelte.js';
  import FolderField from './FolderField.svelte';
  import Advice from './Advice.svelte';
  import Found from './Found.svelte';
  import Registry from './Registry.svelte';
  import Suggested from './Suggested.svelte';
  import {
    type Aside,
    aliasFor,
    aliasOf,
    approveKeys,
    editLanded,
    fieldTextOf,
    hasWeb,
    landed,
    removedFrom,
    withProposedWeb,
  } from './model.js';

  let {
    mode,
    initial,
    proposal,
    server: chosen,
  }: {
    mode: 'add' | 'edit';
    /** The project being edited. */
    initial?: ProjectSetup;
    /** An agent's proposal the form starts from, as it was when the form opened. */
    proposal?: Proposal;
    /** The machine chosen to start with: `local` or a server's name. */
    server?: string;
  } = $props();

  const machine = $derived(appState.session?.machine || 'this machine');
  const live = $derived(appState.connection === 'live');
  const domain = $derived(addressDomain(page.url.hostname));
  const servers = $derived(
    Object.entries(appState.state?.servers ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  );

  // A proposal's machine is its origin, fixed.
  const startServer = untrack(() =>
    initial
      ? initial.server
      : proposal
        ? !proposal.Origin || proposal.Origin === 'local'
          ? 'local'
          : proposal.Origin
        : (chosen ?? 'local'),
  );
  let server = $state(startServer);
  const folders = new FolderList(() => server);
  const detector = new DraftState();
  const names = new NamesCheck();
  // Called off when the form goes: a save still waiting then never moves the user on.
  const gone = new AbortController();
  onDestroy(() => {
    gone.abort();
    folders.close();
    detector.wait.stop();
    names.clear();
    saveWait.stop();
    setupWait.stop();
    removeWait.stop();
  });

  let name = $state(untrack(() => initial?.name ?? ''));
  let aliasText = $state(untrack(() => (initial ? fieldTextOf(initial.alias) : '')));
  // The address follows the name until it is typed in (or the core gave one of its own).
  let aliasFollows = $state(untrack(() => !initial || initial.alias === aliasFor(initial.name)));
  untrack(() => {
    if (initial) folders.text = displayPath(initial.path);
    else if (proposal) folders.text = displayPath(proposal.Path);
  });

  // Whether the proposal still waits: it ends when answered elsewhere, expired, or the agent is
  // gone. The form then still adds the project, without it.
  let endedHere = $state(false);
  onMount(() =>
    followEnvelopes((e) => {
      if (e.kind === 'ended' && proposal && e.id === proposal.ID) endedHere = true;
    }),
  );
  const proposalWaits = $derived(
    !!proposal &&
      !endedHere &&
      (!appState.state || !!appState.state.approvals?.some((a) => a.id === proposal.ID)),
  );
  // What the proposal filled in, which is not a change of the user's.
  // Whether the proposal waited when the save was sent, so the banner doesn't change on the way out.
  let sentWaiting: boolean | undefined = $state();
  let seededWeb = $state(false);
  let seededName = $state('');
  let seededAlias = $state('');

  // What the .nearhostrc asks for that the save approves; the keys sent before, after a 409.
  let approvals: ApprovalItem[] = $state([]);
  let approved: string[] = [];
  let rcChanged = $state(false);

  // The folder last looked at, on which machine. Why it couldn't be is shown at the Folder field,
  // whatever it was (an SSH login that failed too).
  let detected = $state('');
  // A look skipped while the connection wasn't live, done once it is.
  let skipped = $state(false);
  // Whether the name or address was typed since the last look started: its answer keeps them.
  let typedName = false;
  let typedAlias = false;
  // The last save may have happened (its answer was lost and the state couldn't be read): a
  // refusal of the next that finds it in place is the save.
  let lost = false;
  let saving = $state(false);
  let saved = $state(false);
  let problem: Problem | undefined = $state();
  const saveWait = new Wait();

  // The routes the project is added with: each detect's, until they are edited. A new detect
  // replaces them, and says so when they had been edited (or were the project's saved ones). In
  // edit mode the saved folder looked at again keeps its routes, unless the look follows an answer
  // to the registry question or presets enabled, which can work out others.
  let routes: SetupRoute[] = $state(
    untrack(() => structuredClone($state.snapshot(initial?.routes ?? []))),
  );
  // The folder the routes are of: in edit mode, at first the saved folder (its saved routes).
  let routesOf = untrack(() => initial?.path);
  let aside: Aside = $state({});
  let editing = $state(false);
  let edited = $state(false);
  let redone: string | undefined = $state();

  // The answers to the registry question and to enabling presets, and what they said.
  let answering: 'registry' | 'presets' | undefined = $state();
  let answerProblem: Problem | undefined = $state();
  let answerFor: 'registry' | 'presets' | undefined = $state();
  let answerNotes: string[] = $state([]);
  let answerGeneration = 0;
  const setupWait = new Wait();
  const removeWait = new Wait();

  const draft = $derived(detector.draft);
  const trimmedName = $derived(name.trim());
  const alias = $derived(aliasOf(aliasText));
  const nameMessage = $derived(names.result.name);
  const aliasMessage = $derived(names.result.alias);
  const problemField = $derived(problem ? fieldOf(problem, 'folder') : undefined);
  const notes = $derived([...(draft?.notes ?? []), ...answerNotes]);
  const stale = $derived(!!draft && detected !== `${server}\n${storedPath(folders.text.trim())}`);

  const dirty = $derived(
    !saved &&
      (folders.text !== displayPath(initial?.path ?? proposal?.Path ?? '') ||
        name !== (initial ? initial.name : proposal ? seededName : '') ||
        edited ||
        (mode === 'edit' && aliasText !== fieldTextOf(initial?.alias ?? '')) ||
        (!!proposal && aliasText !== seededAlias) ||
        (mode === 'add' && server !== startServer)),
  );

  function machineLabel(key: string) {
    if (key === 'local') return machine;
    const status = appState.state?.servers?.[key]?.status;
    return status && status !== 'connected' ? `${key}, ${status}` : key;
  }

  const machines = $derived([
    { id: 'local', label: machine },
    ...servers.map(([key]) => ({ id: key, label: machineLabel(key) })),
  ]);

  function chooseMachine(next: string) {
    if (next === server) return;
    server = next;
    folders.reset();
    detector.clear();
    names.clear();
    approvals = [];
    rcChanged = false;
    detected = '';
    problem = undefined;
    routes = [];
    routesOf = undefined;
    aside = {};
    editing = false;
    edited = false;
    redone = undefined;
    answerGeneration++;
    answering = undefined;
    answerProblem = undefined;
    answerNotes = [];
    setupWait.stop();
  }

  async function detect(text: string, force: boolean, answered = false) {
    const t = text.trim();
    const key = `${server}\n${storedPath(t)}`;
    if (!t) return;
    if (!live) {
      skipped = true;
      return;
    }
    if (detector.wait.active || (!force && key === detected)) return;
    skipped = false;
    detected = key;
    problem = undefined;
    names.clear();
    typedName = typedAlias = false;
    if (!answered) answerNotes = [];
    answerProblem = undefined;
    // The proposal's name and web port belong to its own folder, not to another one typed since.
    const seed =
      proposal && [proposal.Path, displayPath(proposal.Path)].includes(folders.expanded(t))
        ? proposal
        : undefined;
    const mine = detector.latest + 1;
    const found = await detector.detect(
      server,
      folders.expanded(t),
      mode === 'edit' ? initial?.name : undefined,
    );
    if (!found) {
      // It didn't come to an answer: the same folder is looked at again, on leaving the field too.
      if (detected === key && detector.latest === mine) detected = '';
      return;
    }
    approvals = found.needsApproval ?? [];
    approved = [];
    rcChanged = false;
    // Editing keeps the project's own name and address; adding keeps what was typed meanwhile.
    if (mode === 'add') {
      const foundName = seed?.Name || found.name;
      if (!typedName) name = foundName;
      // The address follows the name (the proposal's, or one typed, over the folder's), unless the
      // .nearhostrc gave one of its own.
      const own = found.alias && found.alias !== aliasFor(found.name) ? found.alias : undefined;
      if (!typedAlias) {
        const given = own ?? aliasFor(name);
        aliasText = fieldTextOf(given);
        aliasFollows = given === aliasFor(name);
      }
      if (seed) {
        seededName = foundName;
        seededAlias = fieldTextOf(own ?? aliasFor(foundName));
      }
      if (name !== found.name || typedAlias) names.change(name.trim(), aliasOf(aliasText));
    }
    const savedFolder =
      mode === 'edit' &&
      !!initial &&
      (found.path === initial.path ||
        [initial.path, displayPath(initial.path)].includes(folders.expanded(t)));
    if (savedFolder && !answered) {
      // The saved folder again: its routes stay as they are, or come back from another folder's.
      if (routesOf === initial.path) return;
      routes = structuredClone($state.snapshot(initial.routes ?? []));
      routesOf = initial.path;
      aside = {};
      editing = false;
      edited = false;
      redone = undefined;
      return;
    }
    redone = edited || (mode === 'edit' && routesOf === initial?.path) ? found.path : undefined;
    routes = structuredClone(found.routes ?? []);
    routesOf = found.path;
    seededWeb = !!seed && seed.Web > 0;
    if (seed && seed.Web > 0) routes = withProposedWeb(routes, seed.Web);
    aside = {};
    editing = false;
    edited = false;
  }

  // A look skipped while the connection was down is done once it is back.
  $effect(() => {
    if (live && skipped) untrack(() => detect(folders.text, false));
  });

  function routesEdited(next: SetupRoute[], kept: Aside) {
    routes = next;
    aside = kept;
    edited = true;
    redone = undefined;
    if (problemField === 'routes') problem = undefined;
  }

  // Answers the registry question or enables presets, then looks at the folder again.
  async function answer(which: 'registry' | 'presets', send: () => Promise<string[]>) {
    if (answering || !live) return;
    const generation = answerGeneration;
    answering = which;
    answerFor = which;
    answerProblem = undefined;
    let said: string[];
    try {
      said = await send();
    } catch (error) {
      if (generation !== answerGeneration) return;
      answerProblem = problemOf(error);
      if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
        setupWait.start(error.retryAfter);
      }
      answering = undefined;
      return;
    }
    if (generation !== answerGeneration) return;
    answering = undefined;
    answerNotes = said;
    await detect(folders.text, true, true);
  }

  const answerRegistry = (choice: 'trust' | 'not-now' | 'never') =>
    answer('registry', async () => {
      const result = await apiClient().send('POST', '/v1/setup/registry', { answer: choice });
      return result?.note ? [result.note] : [];
    });

  const enablePresets = (names: string[]) =>
    answer('presets', async () => {
      const result = await apiClient().send('POST', '/v1/setup/presets', { names });
      return result?.notes ?? [];
    });

  // Editing looks at the saved folder once, for what it asks for and advises, and a proposal at
  // its folder at once, as soon as the core answers (and any wait is over).
  let looked = false;
  $effect(() => {
    if (looked || !live || detector.wait.active) return;
    if (mode === 'edit' && initial) {
      looked = true;
      untrack(() => detect(initial.path, true));
    } else if (mode === 'add' && proposal) {
      looked = true;
      untrack(() => detect(proposal.Path, true));
    }
  });

  function folderTyped() {
    if (!detector.busy && !detector.wait.active) detector.problem = undefined;
    if (problemField === 'path') problem = undefined;
  }

  function nameTyped() {
    typedName = true;
    if (aliasFollows) aliasText = fieldTextOf(aliasFor(name));
    if (problemField === 'name' || problemField === 'alias') problem = undefined;
    names.change(trimmedName, aliasOf(aliasText), mode === 'edit' ? initial?.name : undefined);
  }

  function aliasTyped() {
    typedAlias = true;
    aliasFollows = false;
    if (problemField === 'alias' || problemField === 'name') problem = undefined;
    names.change(trimmedName, aliasOf(aliasText), mode === 'edit' ? initial?.name : undefined);
  }

  const blocked = $derived(
    !live ||
      !draft ||
      stale ||
      detector.busy ||
      !trimmedName ||
      !hasWeb(routes) ||
      names.pending ||
      !!nameMessage ||
      !!aliasMessage ||
      saveWait.active,
  );

  async function save() {
    if (saving || blocked || !draft) return;
    saving = true;
    problem = undefined;
    sentWaiting = proposalWaits;
    const target = server;
    const keys = [...new Set([...approved, ...approveKeys(approvals)])];
    const body = {
      name: trimmedName,
      server: target,
      path: draft.path,
      alias,
      enabled: initial?.enabled ?? true,
      routes,
      approve: keys,
      // The proposal ends the same save when it still waits, else it is left out.
      ...(proposal && proposalWaits ? { proposal: proposal.ID } : {}),
    };
    const from = initial?.name;
    const inPlace = (state: State) =>
      from !== undefined
        ? editLanded(state, body.name, from, target)
        : landed(state, body.name, target);
    let warnings: Message[] = [];
    try {
      const { saved: answer } = await saveOnce(
        () =>
          from !== undefined
            ? apiClient().send('PUT', '/v1/projects/{name}', body, { name: from })
            : apiClient().send('POST', '/v1/projects', body),
        inPlace,
        apiClient(),
        () => untilLive(gone.signal),
      );
      if (answer !== 'landed') warnings = answer.warnings ?? [];
    } catch (error) {
      const found = await landedAfterLoss(error, lost, inPlace, gone.signal);
      if (gone.signal.aborted) return;
      if (!found) {
        lost = error instanceof Unconfirmed;
        failed(error, keys);
        saving = false;
        sentWaiting = undefined;
        return;
      }
    }
    saved = true;
    // The project's page reads the state the save changed: wait a little for it, and else the
    // page says the project is starting rather than that there is none.
    const there = await until(() => !!appState.state?.sites?.[body.name], 3000, gone.signal);
    if (gone.signal.aborted) return;
    saving = false;
    await goto(resolve('/projects/[name]', { name: body.name }), {
      replaceState: true,
      state: {
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(there ? {} : { saved: true }),
      },
    });
  }

  function failed(error: unknown, keys: string[]) {
    const p = problemOf(error);
    if (p.code === 'setup.needs-approval' && p.data?.approvals) {
      // The .nearhostrc changed since it was read: show what it asks for now; add only on a tap.
      approved = keys;
      approvals = p.data.approvals;
      rcChanged = true;
      void reveal('[data-approvals]');
      return;
    }
    problem = p;
    if (error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined) {
      saveWait.start(error.retryAfter);
    }
    const field = fieldOf(p, 'folder');
    void reveal(
      field === 'name'
        ? '#project-name-problem'
        : field === 'alias'
          ? '#project-address-problem'
          : field === 'path'
            ? '#project-folder-problem'
            : field === 'routes'
              ? '[data-problem][data-field="routes"]'
              : '#project-problem',
    );
  }

  // Removing the project, in edit mode.
  let removing = $state(false);
  let removeBusy = $state(false);
  let removeError = $state('');
  let removeButton: HTMLButtonElement | undefined = $state();
  const removeReason = $derived(
    !live
      ? `Can't reach ${machine} right now, so nothing can be removed.`
      : removeWait.active
        ? `Try again in ${countdown(removeWait.left)}.`
        : '',
  );

  async function remove() {
    if (!initial || removeBusy || !live || removeWait.active) return;
    removeBusy = true;
    removeError = '';
    const target = initial.name;
    const knew = !!appState.state?.sites?.[target];
    try {
      await saveOnce(
        () => apiClient().send('DELETE', '/v1/projects/{name}', undefined, { name: target }),
        (state) => removedFrom(state, target, knew),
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

  const primary = $derived({
    label: mode === 'edit' ? 'Save' : trimmedName && draft ? `Add ${trimmedName}` : 'Add a project',
    disabled: blocked,
    busy: saving,
    onclick: save,
  });
</script>

{#snippet foundAside()}
  {#if draft?.registryQuestion}
    <Registry
      busy={answering === 'registry'}
      disabled={!live || detector.busy || setupWait.active}
      problem={answerFor === 'registry' ? answerProblem : undefined}
      waitLeft={setupWait.left}
      onanswer={answerRegistry}
    />
  {/if}
  <Found
    {draft}
    looking={detector.busy ? detector.folder : undefined}
    name={trimmedName}
    {alias}
    {domain}
    {machine}
    home={folders.home}
    {approvals}
    verb={mode === 'edit' ? 'Saving' : 'Adding'}
    changed={rcChanged}
    problem={problemField === 'routes' ? problem : undefined}
    {routes}
    seeded={seededWeb}
    {aside}
    {editing}
    {redone}
    {notes}
    onedit={() => (editing = true)}
    onchange={routesEdited}
    ondone={() => (editing = false)}
  />
  {#if draft && (draft.suggestedPresets ?? []).length > 0}
    <Suggested
      presets={draft.suggestedPresets ?? []}
      busy={answering === 'presets'}
      disabled={!live || detector.busy || setupWait.active}
      problem={answerFor === 'presets' ? answerProblem : undefined}
      waitLeft={setupWait.left}
      onenable={enablePresets}
    />
  {/if}
  {#if draft && (draft.advice ?? []).length > 0}
    <Advice advice={draft.advice ?? []} />
  {/if}
{/snippet}

{#snippet wait(left: number)}
  {#if left > 0}<p class="wait" role="status">Try again in {countdown(left)}.</p>{/if}
{/snippet}

{#snippet message(id: string, m: { title?: string; detail?: string })}
  <div class="message" {id} role="alert">
    <p class="bad">{m.title}</p>
    {#if m.detail}<p class="hint">{m.detail}</p>{/if}
  </div>
{/snippet}

<SetupPage
  title={mode === 'edit' && initial ? `Edit ${initial.name}` : 'Add a project'}
  cancelHref={proposal ? resolve('/approve/[id]', { id: proposal.ID }) : resolve('/')}
  {primary}
  {dirty}
  aside={foundAside}
>
  <form class="fields" onsubmit={(e) => e.preventDefault()} novalidate>
    {#if proposal}
      <p class="banner" role="status" data-proposal-banner>
        {(sentWaiting ?? proposalWaits)
          ? 'An agent asked to add this. Nothing runs until you add it.'
          : 'The agent stopped waiting. You can still add the project.'}
      </p>
    {/if}

    <ConnectionNotice waits="looking at folders and adding" />

    {#if problem && !problemField}
      <div id="project-problem" class="shown" tabindex="-1">
        <ProblemNotice {problem} />
        {@render wait(saveWait.left)}
      </div>
    {/if}

    {#if mode === 'edit' || proposal}
      <div class="machine">
        <p class="label">Machine</p>
        <p class="where">{server === 'local' ? machine : server}</p>
      </div>
    {:else}
      <div class="machine">
        <p class="label" id="machine-label">Machine</p>
        <div class="machines">
          <Segmented
            labelledby="machine-label"
            fill
            options={machines}
            value={server}
            onchange={chooseMachine}
          />
        </div>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve's path, then a query -->
        <a class="link" href={`${resolve('/add/server')}?then=project`}>Add a server</a>
      </div>
    {/if}

    <FolderField
      list={folders}
      machine={server === 'local' ? machine : server}
      problem={problemField === 'path' ? problem : detector.problem}
      waitLeft={problemField === 'path' ? saveWait.left : detector.wait.left}
      disabled={!live}
      describedby={live ? undefined : 'connection-reason'}
      ontype={folderTyped}
      ondetect={detect}
    />

    <div class="grid">
      <div class="field">
        <label for="project-name">Name</label>
        <input
          id="project-name"
          bind:value={name}
          oninput={nameTyped}
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          aria-invalid={nameMessage || problemField === 'name' ? true : undefined}
          aria-describedby={nameMessage || problemField === 'name'
            ? 'project-name-problem'
            : undefined}
        />
        {#if nameMessage}
          {@render message('project-name-problem', nameMessage)}
        {:else if problem && problemField === 'name'}
          <div id="project-name-problem" class="shown" tabindex="-1">
            <ProblemNotice {problem} field="name" />
            {@render wait(saveWait.left)}
          </div>
        {/if}
      </div>
      <div class="field">
        <label for="project-address">Address</label>
        <div class="address" class:invalid={aliasMessage || problemField === 'alias'}>
          <input
            id="project-address"
            class="mono"
            bind:value={aliasText}
            oninput={aliasTyped}
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            aria-invalid={aliasMessage || problemField === 'alias' ? true : undefined}
            aria-describedby={[
              aliasText.includes('.') ? undefined : 'project-address-domain',
              aliasMessage || problemField === 'alias' ? 'project-address-problem' : undefined,
            ]
              .filter(Boolean)
              .join(' ') || undefined}
          />
          {#if !aliasText.includes('.')}
            <span class="domain" id="project-address-domain">.{domain}</span>
          {/if}
        </div>
        {#if aliasMessage}
          {@render message('project-address-problem', aliasMessage)}
        {:else if problem && problemField === 'alias'}
          <div id="project-address-problem" class="shown" tabindex="-1">
            <ProblemNotice {problem} field="alias" />
          </div>
        {/if}
      </div>
    </div>

    {#if mode === 'edit' && initial}
      <div class="remove">
        <button
          type="button"
          class="danger"
          bind:this={removeButton}
          disabled={!live}
          aria-describedby={live ? undefined : 'connection-reason'}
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
    confirmDisabled={!live || removeWait.active}
    onconfirm={remove}
    oncancel={() => {
      removing = false;
      removeButton?.focus();
    }}
  >
    Nearhost stops serving it and forgets its routes. The folder is left as it is.
  </ConfirmDialog>
{/if}

<style>
  .fields {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .machine {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }

  .machines {
    align-self: stretch;
    display: flex;
    --segment-height: 44px;
  }

  .machines :global(.segmented) {
    flex: 1;
    flex-wrap: wrap;
  }

  .banner {
    margin: 0;
    padding: 12px 14px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    line-height: 1.5;
  }

  .where {
    margin: 0;
    min-height: 44px;
    display: flex;
    align-items: center;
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

  .label,
  label {
    margin: 0;
    font-weight: 600;
  }

  .link {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    color: var(--nh-accent);
    font-weight: 600;
    text-decoration: none;
  }

  .link:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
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

  .address {
    display: flex;
    align-items: center;
    min-width: 0;
    border-radius: var(--nh-radius-m);
    border: 1px solid var(--nh-line);
    background: var(--nh-surface);
  }

  .address:focus-within {
    border-color: var(--nh-accent);
  }

  .address.invalid {
    border: 1.5px solid var(--pwa-failed);
  }

  .address input {
    flex: 1;
    border: 0;
    background: none;
    padding-right: 2px;
  }

  .address input[aria-invalid='true'] {
    border: 0;
  }

  .domain {
    flex: none;
    max-width: 60%;
    padding-right: 14px;
    color: var(--nh-muted);
    font-family: var(--nh-font-mono);
    font-size: 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .message p {
    margin: 0;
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
    font-size: 14px;
    font-weight: 600;
  }

  @media (max-width: 599px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
