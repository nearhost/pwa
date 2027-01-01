<script lang="ts">
  // One agent's request, by its id: a proposal to add a project (reviewed in the project form, or
  // declined here), a passthrough, a document or a set of media, with its answers. It follows the
  // state: once the request is gone (answered elsewhere, expired, given up on) it says it is no
  // longer waiting, in place; what the user answered here stays on the page after the core ends
  // the request it took.
  import { onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { readerHref } from '#lib/documents/model.js';
  import { collectionHref } from '#lib/files/model.js';
  import ConnectionNotice from '#lib/shell/ConnectionNotice.svelte';
  import { apiClient, appState, followEnvelopes } from '#lib/state.svelte.js';
  import { Answering } from './answer.svelte.js';
  import { followFit, type Fit } from './fit.js';
  import MediaFiles from './MediaFiles.svelte';
  import RequestCard from './RequestCard.svelte';
  import Said from './Said.svelte';
  import { Steady } from './steady.svelte.js';
  import {
    contextOf,
    docView,
    mediaShown,
    mediaView,
    mono,
    originName,
    passView,
    proposalView,
    q,
    requesterName,
    shownDocTarget,
    type Approval,
    type RequestView,
    type Segment,
  } from './model.js';

  let { id }: { id: string } = $props();

  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 15_000);
    return () => clearInterval(timer);
  });

  // The core's ended envelope for this request, while the page is open.
  let endedHere = $state(false);
  onMount(() =>
    followEnvelopes((e) => {
      if (e.kind === 'ended' && e.id === id) endedHere = true;
    }),
  );

  const machine = $derived(appState.session?.machine || 'this machine');
  const live = $derived(appState.connection === 'live');
  const ctx = $derived(contextOf(appState.state, machine, now));
  const current = $derived(appState.state?.approvals?.find((a) => a.id === id));

  // The request as last seen, for what the page says once it is gone.
  let kept: Approval | undefined = $state();
  let reason = $state('');
  $effect.pre(() => {
    const seen = current;
    if (!seen) return;
    untrack(() => (kept = seen));
  });

  const answering = new Answering(() => ({ connection: appState.connection, machine }));
  let result: HTMLElement | undefined = $state();

  // Media's notes and answers, and how they fit in the window.
  let decide: HTMLElement | undefined = $state();
  let fit: Fit = $state.raw({ stick: false, clear: '' });
  // When the notes last went between the two layouts, which moves the answers. A press just after
  // does nothing, by keyboard too; steady.svelte.ts has the rule for a pointer and any other move.
  let movedAt = -Infinity;
  const settling = 400;
  $effect(() => {
    if (!decide) return;
    let first = true;
    return followFit(decide, (f) => {
      if (!first && f.stick !== fit.stick) movedAt = performance.now();
      first = false;
      fit = f;
    });
  });

  const shown = $derived(current ?? kept);
  // The core makes a new request rather than change one, so this is only in case it ever does.
  const steady = new Steady({
    changed: 'The request had just changed, so nothing was sent. Read it again, then press again.',
  });
  $effect(() => steady.shows(shown && JSON.stringify(shown)));
  const mode = $derived(
    answering.done
      ? 'done'
      : answering.failure?.kind === 'ended'
        ? 'gone'
        : // The core may say it ended before it answers the answer sent here, which ended it.
          current || (kept && answering.busy)
          ? 'open'
          : appState.state
            ? 'gone'
            : 'loading',
  );
  const goneReason = $derived(
    answering.failure?.kind === 'ended'
      ? answering.failure.text
      : kept || endedHere
        ? 'It ended while this page was open: it was answered elsewhere, it expired, or the agent stopped waiting.'
        : 'It was answered, it expired, or the agent stopped waiting before this page opened.',
  );
  const busy = $derived(!!answering.busy);
  const off = $derived(!live || busy);
  const offReason = $derived(live ? [] : ['connection-reason']);
  const describedBy = $derived(offReason[0]);

  // Sends an answer, then takes the focus to what came of it, so it is read out and seen.
  async function send(a: string, ask: () => Promise<unknown>) {
    steady.clear();
    await answering.send(a, ask);
    await tick();
    result?.focus();
  }

  // How long a shown document may take to appear in the state before the page stops waiting to open
  // it and says where it is instead.
  const readerWait = 5000;

  // A document answered Show or Always opens in the reader once the core serves it, in place of
  // this finished request, so Back goes where the person was before. A failed answer stays here,
  // and so does every answer on a core that opens links itself: it has opened the document in a
  // browser tab already.
  const docShown = $derived(
    !!shown?.doc &&
      (answering.done === 'yes' || answering.done === 'always') &&
      !answering.failure &&
      appState.session?.opensLinks !== true,
  );
  let waitedOut = $state(false);
  let leaving = false;
  $effect(() => {
    if (!docShown || waitedOut || leaving) return;
    const target = shownDocTarget(appState.state, shown!.doc!);
    if (!target) return;
    leaving = true;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- readerHref gives the app's own path; the app is served at the root
    void goto(readerHref(target.id, target.path), { replaceState: true });
  });
  $effect(() => {
    if (!docShown) return;
    const timer = setTimeout(() => (waitedOut = true), readerWait);
    return () => clearTimeout(timer);
  });

  // Media answered Show or Always goes to its page at once, in place of this request, as documents
  // do: the answer names the collection, and the page waits for the state to have it. An answer
  // that failed names it too when the files are served all the same.
  let collection = $state('');
  const servedAnyway = $derived(
    answering.failure?.kind === 'not-saved' ? answering.failure.collection : undefined,
  );
  $effect(() => {
    if (!collection || leaving) return;
    if (answering.done !== 'yes' && answering.done !== 'always') return;
    if (answering.failure || appState.session?.opensLinks === true) return;
    leaving = true;
    openFiles(collection, true);
  });
  function openFiles(served: string, replaceState: boolean) {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- collectionHref gives the app's own path; the app is served at the root
    void goto(collectionHref(served), { replaceState, state: { opening: true } });
  }
  // A plain click on the link to them; one that opens another tab is the browser's.
  function followFiles(event: MouseEvent, served: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openFiles(served, false);
  }

  // A proposal is declined here; adding it is the project form's save, which accepts it.
  function decline() {
    const r = reason.trim();
    void send('decline', () =>
      apiClient().send('POST', '/v1/proposals/{id}/decline', { reason: r }, { id }),
    );
  }

  type Kind = 'pass' | 'doc' | 'media';

  const always: Record<Kind, string> = {
    pass: 'open ports',
    doc: 'show documents',
    media: 'show media',
  };

  function answer(kind: Kind, a: 'yes' | 'no' | 'always') {
    if (performance.now() - movedAt < settling) return;
    void send(a, async () => {
      const [body, params] = [{ answer: a }, { id }];
      if (kind === 'pass') {
        await apiClient().send('POST', '/v1/passthroughs/requests/{id}/answer', body, params);
      } else if (kind === 'doc') {
        await apiClient().send('POST', '/v1/documents/requests/{id}/answer', body, params);
      } else {
        const path = '/v1/media/requests/{id}/answer';
        const said = await apiClient().send('POST', path, body, params);
        collection = said.collection;
      }
    });
  }

  // The project form, opened from the proposal.
  const reviewHref = (proposal: string) =>
    `${resolve('/add/project')}?proposal=${encodeURIComponent(proposal)}`;

  /** What came of the answer, in the request's words. */
  function doneText(a: Approval, said: string): Segment[] {
    if (a.proposal) return ['Declined. The agent was told no.'];
    const r = a.pass ?? a.doc ?? a.media;
    if (!r) return ['Answered.'];
    const who = q(requesterName(r.Requester));
    const where = q(originName(r.Origin, ctx));
    // Taken as Always allow, and saved as it.
    const always = said === 'always' && !answering.failure;
    if (said === 'no') return ['Declined. ', who, ' was told no.'];
    if (a.pass) {
      const opened: Segment[] = [`Port ${a.pass.Remote} is open on ${machine}.`];
      return always
        ? [...opened, ' ', who, ' on ', where, ' can open more without asking.']
        : opened;
    }
    if (a.media) {
      const files = mediaShown(a.media);
      return always
        ? [...files, ' ', who, ' on ', where, ' can show images, video and audio without asking.']
        : files;
    }
    const doc = a.doc!;
    const shownDoc: Segment[] = [mono(doc.Doc), ' is shown in Files.'];
    return always
      ? [...shownDoc, ' ', who, ' can show documents from this folder without asking.']
      : shownDoc;
  }
</script>

{#snippet problem()}
  {#if answering.failure && answering.failure.kind !== 'ended'}
    {#if answering.done}
      <p class="problem" role="alert">{answering.failure.text}</p>
    {:else}
      <p class="problem" role="alert" tabindex="-1" bind:this={result}>
        {answering.failure.text}
      </p>
    {/if}
  {/if}
{/snippet}

{#snippet sending()}
  {#if answering.busy}<p class="sending">Sending…</p>
  {:else if steady.text}<p class="sending" role="alert">{steady.text}</p>{/if}
{/snippet}

{#snippet finished(a: Approval)}
  <p class="done" role="status" tabindex="-1" bind:this={result}>
    <Said segments={doneText(a, answering.done ?? '')} />
  </p>
  {@render problem()}
  {#if a.media && servedAnyway}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- collectionHref gives the app's own path; the app is served at the root -->
    <a
      class="back"
      href={collectionHref(servedAnyway)}
      onclick={(e) => followFiles(e, servedAnyway)}
    >
      {a.media.Files.length === 1 ? 'Open the file' : 'Open the files'}
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  {:else if a.doc && waitedOut}
    <a class="back" href={resolve('/files')}>Open Files</a>
  {:else}
    <a class="back" href={resolve('/')}>Back to the overview</a>
  {/if}
{/snippet}

{#snippet noteAt(v: RequestView, i: number)}
  <p class="note" id={`note-${i}`} data-note><Said segments={v.notes[i]} /></p>
{/snippet}

<!-- The three answers of a request that isn't a proposal, each described by its notes: the last is
  what Always allow does, which goes above that answer when apart. -->
{#snippet answers(kind: Kind, a: Approval, yes: string, v: RequestView, apart = false)}
  {@const r = (a.pass ?? a.doc ?? a.media)!}
  {@const last = v.notes.length - 1}
  {@const ids = v.notes.map((_, i) => `note-${i}`)}
  {@const once = [...offReason, ...(v.canAlways ? ids.slice(0, last) : ids)].join(' ') || undefined}
  <div class="answers" data-answers {@attach steady.attach}>
    <div class="row">
      <button
        type="button"
        class="primary"
        disabled={off}
        aria-busy={answering.busy === 'yes'}
        aria-describedby={once}
        onclick={() => answer(kind, 'yes')}
      >
        {yes}
      </button>
      <button
        type="button"
        disabled={off}
        aria-busy={answering.busy === 'no'}
        aria-describedby={once}
        onclick={() => answer(kind, 'no')}
      >
        Decline
      </button>
    </div>
    {#if v.canAlways}
      {#if apart}{@render noteAt(v, last)}{/if}
      <button
        type="button"
        class="always"
        disabled={off}
        aria-busy={answering.busy === 'always'}
        aria-describedby={[...offReason, ids[last]].join(' ')}
        onclick={() => answer(kind, 'always')}
      >
        <!-- One element, or each part would be a flex item of the button's own. -->
        <span>
          Always allow <bdi>{q(requesterName(r.Requester)).text}</bdi> to {always[kind]} on
          <bdi>{q(originName(r.Origin, ctx)).text}</bdi>
        </span>
      </button>
    {/if}
    {@render sending()}
  </div>
{/snippet}

<div class="request">
  {#if mode === 'loading'}
    <h1>Waiting for you</h1>
    <ConnectionNotice waits="answering" />
    <p class="quiet">{appState.connection === 'signed-out' ? '' : `Connecting to ${machine}…`}</p>
  {:else if mode === 'gone' || !shown}
    <RequestCard icon="check" tone="quiet" title={['This request is no longer waiting']}>
      <p class="note" tabindex="-1" bind:this={result}>{goneReason}</p>
      <a class="back" href={resolve('/')}>Back to the overview</a>
    </RequestCard>
  {:else if shown.proposal}
    {@const v = proposalView(shown.proposal, ctx)}
    <RequestCard
      icon="code"
      title={v.title}
      intro={v.intro}
      waits={mode === 'open' ? v.waits : undefined}
    >
      {#if mode === 'done'}
        {@render finished(shown)}
      {:else}
        <ConnectionNotice waits="answering" />
        <dl class="fields">
          {#each v.fields as field (field.label)}
            <dt>{field.label}</dt>
            <dd dir="auto"><Said segments={field.value} /></dd>
          {/each}
        </dl>
        {#each v.notes as note, i (i)}
          <p class="note" data-proposal-note><Said segments={note} /></p>
        {/each}
        <label class="reason">
          Reason to tell the agent, if you decline
          <input type="text" bind:value={reason} placeholder="Optional" autocomplete="off" />
        </label>
        {@render problem()}
        <div class="answers" data-answers {@attach steady.attach}>
          <div class="row">
            {#if v.canAdd}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve's path, then a query -->
              <a class="primary" href={reviewHref(shown.id)}>Review and add</a>
            {/if}
            <button
              type="button"
              disabled={off}
              aria-busy={answering.busy === 'decline'}
              aria-describedby={describedBy}
              onclick={decline}
            >
              Decline
            </button>
          </div>
          {@render sending()}
        </div>
      {/if}
    </RequestCard>
  {:else if shown.pass || shown.doc}
    {@const kind = shown.pass ? 'pass' : 'doc'}
    {@const v = shown.pass ? passView(shown.pass, ctx) : docView(shown.doc!, ctx)}
    <RequestCard
      icon={kind === 'pass' ? 'port' : 'document'}
      title={[v.title]}
      intro={v.intro}
      waits={mode === 'open' ? v.waits : undefined}
    >
      {#if mode === 'done'}
        {@render finished(shown)}
      {:else}
        <ConnectionNotice waits="answering" />
        <dl class="fields">
          {#each v.fields as field (field.label)}
            <dt>{field.label}</dt>
            <dd dir="auto"><Said segments={field.value} /></dd>
          {/each}
        </dl>
        {#each v.notes, i}
          {@render noteAt(v, i)}
        {/each}
        {@render problem()}
        {@render answers(
          kind,
          shown,
          shown.pass ? `Open port ${shown.pass.Remote}` : 'Show the document',
          v,
        )}
      {/if}
    </RequestCard>
  {:else if shown.media}
    {@const v = mediaView(shown.media, ctx)}
    <RequestCard
      icon="image"
      title={[v.title]}
      intro={v.intro}
      waits={mode === 'open' ? v.waits : undefined}
    >
      {#if mode === 'done'}
        {@render finished(shown)}
      {:else}
        <ConnectionNotice waits="answering" />
        <MediaFiles files={v.files} folder={v.folder} />
        {@render problem()}
        <!-- The list may be long: while an answer is in view, so is what it does. Only the notes
          move between the two layouts, so an answer keeps the focus. -->
        <div class="decide" class:stick={fit.stick} style={fit.clear} bind:this={decide}>
          {#if fit.stick}
            <div class="notes">
              {#each v.notes, i}
                {@render noteAt(v, i)}
              {/each}
            </div>
          {:else}
            {@render noteAt(v, 0)}
          {/if}
          {@render answers(
            'media',
            shown,
            v.files.length === 1 ? 'Show the file' : 'Show the files',
            v,
            !fit.stick,
          )}
        </div>
      {/if}
    </RequestCard>
  {:else}
    <RequestCard icon="waiting" title={['A request waits for your answer']}>
      <p class="note">This version of the app can't show this kind of request.</p>
      <a class="back" href={resolve('/')}>Back to the overview</a>
    </RequestCard>
  {/if}
</div>

<style>
  .request {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }

  .quiet {
    margin: 0;
    color: var(--nh-muted);
  }

  /* Each note close above its answer, and drawn tighter: there is little room. */
  .decide {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .decide:not(.stick) :global(.note) {
    padding-block: 6px;
  }

  .decide:not(.stick) :global(.answers .note) {
    margin: 6px 0 -4px;
  }

  .decide:not(.stick) :global(.answers button.always) {
    padding-block: 4px;
  }

  .decide.stick {
    /* The card's own gap, which differs with the width. */
    gap: inherit;
    /* The notes are over the answers here, and under the header still. */
    isolation: isolate;
  }

  /* Scrolled past, the notes stay below the band and the header with its border, and the answers
     go under them. */
  .notes {
    position: sticky;
    top: calc(var(--pwa-band) + 65px);
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: inherit;
    background: var(--nh-surface);
  }

  /* An answer that takes the focus is scrolled clear of the bars and the notes. */
  .decide :global(button) {
    scroll-margin: var(--clear-top-show) 0 var(--clear-bottom);
  }

  .decide :global(button + button) {
    scroll-margin-top: var(--clear-top-decline);
  }

  .decide :global(button.always) {
    scroll-margin-top: var(--clear-top-always);
  }

  .request :global([tabindex='-1']:focus:not(li)) {
    outline: none;
  }
</style>
