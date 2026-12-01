<script lang="ts">
  // The aside "What Nearhost found", as the canvas's: the preset that worked out the routes (or
  // none), the routes by host and port, why the folder's .nearhostrc can't be used, what in it needs
  // approval (which adding approves), and the agents' way to do the same.
  import type { ApprovalItem, Draft, Message, Problem } from '#lib/api/types.js';
  import ProblemNotice from '../ProblemNotice.svelte';
  import { publicAddressSentence, routeRows, tilde } from './model.js';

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
    problem,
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
    /** A save's problem with the routes. */
    problem?: Problem;
  } = $props();

  const rows = $derived(draft ? routeRows(draft.routes, alias, domain, machine) : []);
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
          <p class="approves">Adding {name || 'the project'} approves these.</p>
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
