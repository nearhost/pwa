<script lang="ts">
  // The aside "What Nearhost found", as the canvas's: the preset that worked out the routes (or
  // none), the routes by host and port, why the folder's .nearhostrc can't be used, what in it needs
  // approval (which adding approves), and the agents' way to do the same.
  import type { ApprovalItem, Draft, Message, Problem, SetupRoute } from '#lib/api/types.js';
  import ProblemNotice from '../ProblemNotice.svelte';
  import { type Aside, hasWeb, publicAddressSentence, routeRows, tilde } from './model.js';
  import RoutesEditor from './RoutesEditor.svelte';

  let {
    draft,
    looking,
    name,
    alias,
    domain,
    machine,
    home,
    approvals,
    changed = false,
    verb = 'Adding',
    problem,
    routes,
    seeded = false,
    aside,
    editing = false,
    redone,
    notes = [],
    onedit,
    onchange,
    ondone,
  }: {
    draft?: Draft;
    /** The folder being looked at, while it is. */
    looking?: string;
    name: string;
    alias: string;
    /** The domain the overview shows addresses under. */
    domain: string;
    /** The core's machine, which serves the routes. */
    machine: string;
    home?: string;
    /** What the .nearhostrc asks for that needs approval, as shown now. */
    approvals: ApprovalItem[];
    /** The .nearhostrc asked for something new when the project was added. */
    changed?: boolean;
    /** What the save is called in "Adding {name} approves these." */
    verb?: 'Adding' | 'Saving';
    /** A save's problem with the routes. */
    problem?: Problem;
    /** The routes the project is added with: the draft's, as edited. */
    routes: SetupRoute[];
    /** A folder with no ports was given its web port (an agent's proposal): list it, don't ask. */
    seeded?: boolean;
    /** Hosts set aside from routes made other than web. */
    aside: Aside;
    /** The routes are being edited, in place of the list. */
    editing?: boolean;
    /** The folder the routes were worked out again for, after edits were thrown away. */
    redone?: string;
    /** What the core and the answers to its questions say about the folder. */
    notes?: string[];
    onedit: () => void;
    onchange: (routes: SetupRoute[], aside: Aside) => void;
    ondone: () => void;
  } = $props();

  const rows = $derived(draft ? routeRows(routes, alias, domain, machine) : []);
  const empty = $derived(!!draft && !seeded && (draft.routes?.length ?? 0) === 0);
  const asProblem = (m: Message): Problem => ({
    ...m,
    error: m.code ?? 'problem',
    title: m.title ?? '',
  });
</script>

<section class="found" aria-label="What Nearhost found">
  <div class="card">
    {#if looking}
      <p class="quiet" role="status">Looking at {tilde(looking, home)}…</p>
    {:else if draft}
      <div class="head">
        {#if draft.preset}
          <p class="title">{draft.preset.name}, from the preset</p>
          <p class="sub">Found in {tilde(draft.path, home)}</p>
        {:else}
          <p class="title">No preset matched</p>
          <p class="sub">{tilde(draft.path, home)}</p>
        {/if}
      </div>
      {#if redone}
        <p class="redone" role="status">
          The routes were worked out again for {tilde(redone, home)}.
        </p>
      {/if}
      {#key draft}
        {#if empty || editing}
          <RoutesEditor
            {routes}
            {aside}
            {machine}
            {alias}
            {empty}
            folder={tilde(draft.path, home)}
            {onchange}
            ondone={empty ? undefined : ondone}
          />
        {:else}
          {#if rows.length > 0}
            <ul class="routes" aria-label="Routes">
              {#each rows as row, i (i)}
                <li>
                  {#if row.kind === 'web'}
                    <span class="host">{row.host}</span><span class="port">:{row.port}</span>
                  {:else}
                    <span class="host">{row.text}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
          {#if !hasWeb(routes)}
            <p class="needs" role="status">Make one route web to add the project.</p>
          {/if}
          <div class="edit">
            <button type="button" onclick={onedit}>Edit routes</button>
          </div>
        {/if}
      {/key}
      {#if draft.nearhostrc.problem || problem}
        <div class="problems">
          {#if draft.nearhostrc.problem}<ProblemNotice
              problem={asProblem(draft.nearhostrc.problem)}
            />{/if}
          {#if problem}<ProblemNotice {problem} field="routes" />{/if}
        </div>
      {/if}
      {#if approvals.length > 0}
        <div class="asks" data-approvals>
          {#if changed}
            <p class="changed" role="status">
              The .nearhostrc changed. Check what it asks for now.
            </p>
          {/if}
          <p class="label" id="asks-label">The folder's .nearhostrc asks for</p>
          <ul aria-labelledby="asks-label">
            {#each approvals as item (item.key)}
              {@const hides = publicAddressSentence(item, machine)}
              <li>
                <span>{item.text}</span>
                {#if hides}<span class="hides">{hides}</span>{/if}
              </li>
            {/each}
          </ul>
          <p class="approves">{verb} {name || 'the project'} approves these.</p>
        </div>
      {/if}
      {#if notes.length > 0}
        <div class="notes">
          {#each notes as note, i (i)}<p>{note}</p>{/each}
        </div>
      {/if}
    {:else}
      <p class="quiet">Choose a folder, and what Nearhost finds in it shows here.</p>
    {/if}
  </div>
  <p class="hint">
    An agent can do this for you: <code>/nearhost add</code> fills in this form and asks you here before
    anything runs.
  </p>
</section>

<style>
  .found {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .card {
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
    border-radius: var(--nh-radius-l);
    overflow: hidden;
  }

  p {
    margin: 0;
  }

  .quiet {
    padding: 16px 18px;
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .head {
    padding: 16px 18px;
    border-bottom: 1px solid var(--nh-line);
  }

  .title {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .sub {
    margin-top: 2px;
    color: var(--nh-muted);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .routes li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 52px;
    padding: 0 18px;
    border-bottom: 1px solid var(--nh-line);
  }

  .routes li:last-child {
    border-bottom: 0;
  }

  .host {
    flex: 1;
    min-width: 0;
    font-family: var(--nh-font-mono);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .port {
    color: var(--nh-muted);
    font-size: 13px;
  }

  .redone,
  .needs {
    padding: 12px 18px 0;
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
  }

  .edit {
    padding: 8px 18px 14px;
  }

  .edit button {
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

  .edit button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .notes {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 18px 14px;
    border-top: 1px solid var(--nh-line);
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .problems {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 18px;
    border-top: 1px solid var(--nh-line);
  }

  .asks {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 18px 16px;
    border-top: 1px solid var(--nh-line);
    font-size: 14px;
    line-height: 1.5;
  }

  .changed {
    padding: 10px 12px;
    border-radius: var(--nh-radius-m);
    background: var(--pwa-warn-bg);
    border: 1px solid var(--pwa-warn-line);
    color: var(--pwa-warn-body);
  }

  .label {
    font-weight: 600;
  }

  .asks ul {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-left: 18px;
    list-style: disc;
    color: var(--nh-body);
  }

  .asks li {
    overflow-wrap: anywhere;
  }

  .hides {
    display: block;
    margin-top: 2px;
    color: var(--nh-muted);
  }

  .approves {
    color: var(--nh-text);
    font-weight: 600;
  }

  .hint {
    padding: 14px 16px;
    border-radius: var(--nh-radius-l);
    border: 1px solid var(--nh-line);
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
  }

  code {
    font-family: var(--nh-font-mono);
    color: var(--nh-text);
  }
</style>
