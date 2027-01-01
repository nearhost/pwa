<script module lang="ts">
  // The change each project's page showed when it lost the core: the offline view takes its place,
  // and another is made once the core is back, whose person read this one.
  const readBefore: Record<string, string | undefined> = {};
</script>

<script lang="ts">
  // A project's change request: what its .nearhostrc asks for that needs approval, why each item
  // does, and what is served now against what the change serves, with Approve and Decline sent
  // with the change's SHA-256. It follows the state: a change answered elsewhere says it is no
  // longer waiting; one the file replaced while open says so and shows the new one.
  import { tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import { apiClient, appState } from '#lib/state.svelte.js';
  import { Answering } from './answer.svelte.js';
  import { answered } from './answered.svelte.js';
  import Dropped from './Dropped.svelte';
  import RequestCard from './RequestCard.svelte';
  import { changeView, q } from './model.js';
  import { Steady } from './steady.svelte.js';

  let { name }: { name: string } = $props();
  const called = $derived(q(name).text);

  const machine = $derived(appState.session?.machine || 'this machine');
  const live = $derived(appState.connection === 'live');
  const status = $derived(appState.state?.projects?.[name]);
  const pending = $derived(status?.Pending ?? undefined);
  const view = $derived(
    pending ? changeView(name, pending, appState.state?.sites?.[name]?.routes ?? []) : undefined,
  );

  // The last change seen here, and how often the file was replaced while the page was open.
  const before = untrack(() => readBefore[name]);
  let lastSha: string | undefined = $state(before);
  let replaced = $state(0);
  $effect.pre(() => {
    const sha = pending?.SHA256;
    if (!sha) return;
    untrack(() => {
      if (lastSha && sha !== lastSha) replaced++;
      lastSha = sha;
    });
  });
  const seen = $derived(!!lastSha);
  $effect(() => {
    const project = name;
    delete readBefore[project];
    return () =>
      untrack(() => {
        if (appState.connection !== 'live' && !answering.done) readBefore[project] = lastSha;
      });
  });

  const answering = new Answering(() => ({ connection: appState.connection, machine }));
  $effect(() => {
    answered.here = !!answering.done;
    return () => (answered.here = false);
  });
  const busy = $derived(!!answering.busy);
  const off = $derived(!live || busy);
  const describedBy = $derived(live ? undefined : 'connection-reason');

  let result: HTMLElement | undefined = $state();
  // The file can be replaced at any moment: only what was read is answered.
  const steady = new Steady(
    {
      changed:
        'The .nearhostrc file changed since you last looked, so nothing was sent. Check what it asks for now, then press again.',
      came: 'This had only just come up, so nothing was sent. Read it, then press again.',
    },
    before,
  );
  $effect(() => steady.shows(pending?.SHA256));

  // The change that was answered. Another may have taken its place on the way: the core says yes to
  // a Decline of the old one and keeps the new one waiting.
  let answeredSha: string | undefined = $state();
  const another = $derived(!!answering.done && !!pending && pending.SHA256 !== answeredSha);
  let heading: HTMLElement | undefined = $state();
  async function showAnother() {
    answering.done = undefined;
    await tick();
    heading?.focus();
  }

  // Sends the answer, for the change on the screen and no later one, then takes the focus to what
  // came of it.
  async function send(which: 'accept' | 'decline') {
    const sha = steady.key;
    if (!sha) return;
    steady.clear();
    answeredSha = sha;
    await answering.send(which, () =>
      which === 'accept'
        ? apiClient().send('POST', '/v1/projects/{name}/change/accept', { sha }, { name })
        : apiClient().send('POST', '/v1/projects/{name}/change/decline', { sha }, { name }),
    );
    await tick();
    result?.focus();
  }
</script>

<div class="change">
  <h1 tabindex="-1" bind:this={heading}>Change to <bdi>{called}</bdi></h1>
  {#if answering.done}
    <RequestCard
      icon="check"
      tone="quiet"
      level={2}
      title={[answering.done === 'accept' ? 'Approved' : 'Declined']}
    >
      <p class="done" role="status" tabindex="-1" bind:this={result}>
        {#if answering.done === 'accept'}
          Approved what .nearhostrc asks for.
        {:else}
          Declined. <bdi>{called}</bdi> keeps serving what was approved before.
        {/if}
      </p>
      <div role="status" class:visually-hidden={!another}>
        {#if another}
          <p class="note">
            The file changed since, and what it asks for now waits for your answer.
          </p>
        {/if}
      </div>
      {#if another}
        <button type="button" class="back" onclick={showAnother}>See what it asks for now</button>
      {/if}
      <a class="back" href={resolve('/')}>Back to the overview</a>
    </RequestCard>
  {:else if !appState.state}
    <ConnectionNotice waits="answering" />
    <p class="quiet">{appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}</p>
  {:else if !view || !pending}
    <RequestCard icon="check" tone="quiet" level={2} title={['This request is no longer waiting']}>
      <p class="note">
        {#if seen}
          It ended while this page was open: it was approved or declined elsewhere, or the file
          changed back.
        {:else if status}
          <bdi>{called}</bdi>'s .nearhostrc asks for nothing that needs approval now.
        {:else}
          There is no project called <bdi>{called}</bdi> on {machine}.
        {/if}
      </p>
      <a class="back" href={resolve('/')}>Back to the overview</a>
    </RequestCard>
  {:else}
    <RequestCard
      icon="document"
      level={2}
      title={['Approve what its .nearhostrc asks for?']}
      intro={view.intro}
    >
      <ConnectionNotice waits="answering" />
      <!-- There before what it says, and new each time, so that each is read out. -->
      <div role="status" class:visually-hidden={!replaced}>
        {#key replaced}
          {#if replaced}
            <p class="note" data-replaced>
              The .nearhostrc changed again while this page was open ({replaced === 1
                ? 'once'
                : `${replaced} times`}). This is what it asks for now.
            </p>
          {/if}
        {/key}
      </div>
      {#if view.items.length > 0}
        <div class="block">
          <h3>Needs your approval</h3>
          <ul class="items">
            {#each view.items as item, i (i)}
              <li>
                <span dir="auto" class="item">
                  {#each item.what as s, j (j)}{#if typeof s === 'string'}{s}{:else}<bdi
                        class:mono={s.mono}
                      >
                        {s.text}
                      </bdi>{/if}{/each}
                </span>
                <span class="why"><bdi>{item.why}</bdi></span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if view.diff.length > 0}
        <div class="block">
          <h3>What it serves after the change</h3>
          <ul class="diff" aria-label="What it serves after the change">
            {#each view.diff as line, i (i)}
              <li data-sign={line.sign}>
                <span class="sign" aria-hidden="true">{line.sign === ' ' ? '' : line.sign}</span>
                <span class="visually-hidden">
                  {line.sign === '+' ? 'New: ' : line.sign === '-' ? 'No longer served: ' : ''}
                </span><bdi>{line.text}</bdi>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if answering.failure}
        <p class="problem" role="alert" tabindex="-1" bind:this={result}>
          {answering.failure.text}
        </p>
      {/if}
      <div class="answers" data-answers {@attach steady.attach}>
        <div class="row">
          <button
            type="button"
            class="primary"
            disabled={off}
            aria-busy={answering.busy === 'accept'}
            aria-describedby={describedBy}
            onclick={() => send('accept')}
          >
            Approve the change
          </button>
          <button
            type="button"
            disabled={off}
            aria-busy={answering.busy === 'decline'}
            aria-describedby={describedBy}
            onclick={() => send('decline')}
          >
            Decline
          </button>
        </div>
        {#if answering.busy}<p class="sending">Sending…</p>
        {/if}
      </div>
    </RequestCard>
    <Dropped {steady} />
  {/if}
</div>

<style>
  .change {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }

  .change > h1 {
    width: 100%;
    max-width: 600px;
    margin: 0 auto;
  }

  .quiet {
    margin: 0;
    color: var(--nh-muted);
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h3 {
    margin: 0;
    color: var(--nh-muted);
    font-size: 14px;
    font-weight: 500;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-l);
    overflow: hidden;
  }

  li {
    padding: 12px 16px;
    border-bottom: 1px solid var(--nh-line);
    overflow-wrap: anywhere;
  }

  li:last-child {
    border-bottom: 0;
  }

  .items li {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    justify-content: space-between;
  }

  .item {
    min-width: 0;
  }

  .why {
    color: var(--pwa-warn-body);
    font-size: 14px;
  }

  .mono,
  .diff {
    font-family: var(--nh-font-mono);
    font-size: 14px;
  }

  .diff li {
    display: flex;
    gap: 10px;
    padding: 8px 16px;
  }

  .sign {
    flex: none;
    width: 1ch;
  }

  .diff li[data-sign='+'] {
    background: var(--pwa-running-bg);
  }

  .diff li[data-sign='+'] .sign {
    color: var(--pwa-running);
  }

  .diff li[data-sign='-'] {
    color: var(--pwa-failed);
    text-decoration: line-through;
  }

  .change :global([tabindex='-1']:focus) {
    outline: none;
  }
</style>
