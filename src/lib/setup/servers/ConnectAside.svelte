<script lang="ts">
  // The aside of the server form, "Connecting from {machine}": a row per step of the connection,
  // each with a check (done), a ring (working, or waiting for the user) or a cross (failed), and
  // what the user can do there: trust the key, make a key, switch to a password, type it. Every
  // button is off while the connection to the core isn't live, and points at the reason.
  import { tick } from 'svelte';
  import ProblemNotice from '../ProblemNotice.svelte';
  import { countdown } from '../wait.svelte.js';
  import type { Connection, ConnectStep } from './connect.svelte.js';
  import { account as accountOf, keyTypeOf } from './model.js';

  let {
    connection,
    machine,
    host,
    user,
    live,
  }: {
    connection: Connection;
    machine: string;
    /** The Host and User fields, for the account a password is for. */
    host: string;
    user: string;
    live: boolean;
  } = $props();

  // The password lives in this field alone: it is sent as typed and the field is emptied then.
  let password = $state('');
  let field: HTMLInputElement | undefined = $state();
  let section: HTMLElement | undefined = $state();

  const left = (action: Parameters<Connection['waitLeft']>[0]) => connection.waitLeft(action);

  const account = $derived(accountOf(user.trim(), host.trim()));
  const describedBy = $derived(live ? undefined : 'connection-reason');
  const fingerprintOf = (s: { fingerprint: string; keyType: string }) =>
    `${s.fingerprint} ${keyTypeOf(s.keyType)}`.trim();

  function signIn(event: SubmitEvent) {
    event.preventDefault();
    if (!live) return;
    if (password === '') {
      field?.focus();
      return;
    }
    // Emptied only once it is sent: a sign-in that waits or is busy keeps what was typed.
    if (connection.signIn(password)) password = '';
  }

  // The form is going on to save once signed in, and has stopped for what only the user can give:
  // that is focused, so one tap or one password carries on.
  $effect(() => {
    if (!connection.following || !connection.asking || connection.asking === 'password-offer') {
      return;
    }
    void tick().then(() => section?.querySelector<HTMLElement>('[data-asks]')?.focus());
  });

  // The field is emptied after every answer, and whenever the password step goes away (another
  // host, a reset, the key chosen instead), so a password never comes back for another account.
  const passwordStep = $derived(connection.steps.find((s) => s.id === 'password'));
  $effect(() => {
    if (!passwordStep || passwordStep.kind === 'installed') {
      password = '';
    } else if (passwordStep.mark === 'failed' && !passwordStep.busy) {
      password = '';
      void tick().then(() => field?.focus());
    }
  });
</script>

{#snippet wait(action: Parameters<Connection['waitLeft']>[0])}
  {@const seconds = left(action)}
  {#if seconds > 0}<p class="wait" role="status">Try again in {countdown(seconds)}.</p>{/if}
{/snippet}

{#snippet mark(step: ConnectStep)}
  {#if step.mark === 'done'}
    <svg class="icon done" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
  {:else if step.mark === 'failed'}
    <svg class="icon failed" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" />
    </svg>
  {:else}
    <span class="ring" class:spin={step.mark === 'working'} aria-hidden="true"></span>
  {/if}
{/snippet}

<section class="aside" aria-labelledby="connecting-heading" data-connect bind:this={section}>
  <h2 id="connecting-heading">Connecting from {machine}</h2>
  {#if connection.steps.length === 0}
    <p class="idle">{machine} checks that it can sign in to the server before it is saved.</p>
  {:else}
    <ol aria-live="polite">
      {#each connection.steps as step (step.id)}
        <li data-step={step.id} data-mark={step.mark}>
          <div class="line">
            {@render mark(step)}
            <div class="text">
              {#if step.id === 'reach'}
                {#if step.mark === 'working'}
                  Reaching {host.trim()}…
                {:else if step.mark === 'done'}
                  Reached {step.host} on port {step.port}
                {:else}
                  Couldn't reach {host.trim()}
                {/if}
              {:else if step.id === 'host-key'}
                {#if step.kind === 'trusted'}
                  Trusted its host key<br /><span class="mono">{fingerprintOf(step)}</span>
                {:else if step.kind === 'indirect'}
                  {step.host} is reached through another host, so {machine}'s ssh checks its key
                {:else if step.kind === 'unknown'}
                  {step.host} shows this key<br /><span class="mono">{fingerprintOf(step)}</span>
                {:else}
                  {step.host} shows a different key from the one {machine} knows
                {/if}
              {:else if step.id === 'key'}
                {#if step.mark === 'working'}
                  Looking for {machine}'s SSH key…
                {:else if step.mark === 'done'}
                  Signing in with <span class="mono">{step.path}</span>
                {:else if step.mark === 'failed'}
                  {machine}'s SSH key can't be used
                {:else if step.kind === 'none'}
                  {machine} has no SSH key yet
                {:else if step.canMake}
                  {step.path} has a passphrase, which Nearhost can't type in the background. Add it to
                  the ssh agent on {machine}, or make a key without one.
                {:else}
                  {step.path} has a passphrase, which Nearhost can't type in the background. Add it to
                  the ssh agent on {machine}, then try again.
                {/if}
              {:else if step.id === 'sign-in'}
                {#if step.mark === 'working'}
                  Signing in…
                {:else if step.mark === 'done'}
                  Signed in
                {:else if step.kind === 'key-refused'}
                  {account} didn't take {machine}'s key
                {:else}
                  Couldn't sign in
                {/if}
              {:else if step.kind === 'installed'}
                Installed {machine}'s key and signed in
              {:else if step.kind === 'refused'}
                <strong id="password-said">{account} refused that password</strong>
                {#if step.attemptsLeft !== undefined}
                  <span class="left">
                    {step.attemptsLeft}
                    {step.attemptsLeft === 1 ? 'try' : 'tries'} left
                  </span>
                {/if}
              {:else if step.kind === 'wait' && left('sign-in') > 0}
                <strong id="password-said">
                  Too many refused passwords for {account}. Try again in {countdown(
                    left('sign-in'),
                  )}.
                </strong>
              {:else}
                <strong id="password-said">{account} asks for a password</strong>
              {/if}
            </div>
          </div>

          {#if step.id === 'reach' && step.mark === 'failed'}
            <ProblemNotice problem={step.problem} />
            {@render wait('connect')}
          {:else if step.id === 'host-key' && step.kind === 'unknown'}
            <p class="note">Trust it only if this is the server you expect.</p>
            {#if step.problem}<ProblemNotice problem={step.problem} />{/if}
            {@render wait('trust')}
            <button
              type="button"
              class="action"
              data-asks
              disabled={!live || step.busy || left('trust') > 0}
              aria-busy={step.busy || undefined}
              aria-describedby={describedBy}
              onclick={() => connection.trust()}
            >
              Trust this key
            </button>
          {:else if step.id === 'host-key' && step.kind === 'changed' && step.problem}
            <ProblemNotice problem={step.problem} />
            {@render wait('connect')}
          {:else if step.id === 'key' && step.mark === 'waiting' && step.canMake}
            {#if step.problem}<ProblemNotice problem={step.problem} />{/if}
            {@render wait('make-key')}
            <button
              type="button"
              class="action"
              data-asks
              disabled={!live || step.busy || left('make-key') > 0}
              aria-busy={step.busy || undefined}
              aria-describedby={describedBy}
              onclick={() => connection.makeKey()}
            >
              Make a key on {machine}
            </button>
          {:else if step.id === 'key' && step.mark === 'failed'}
            <ProblemNotice problem={step.problem} />
            {@render wait('connect')}
          {:else if step.id === 'sign-in' && step.mark === 'failed'}
            {#if step.kind === 'key-refused'}
              {#if step.offerPassword}
                <button type="button" class="link" onclick={() => connection.usePassword()}>
                  Sign in with a password once to install it
                </button>
              {/if}
            {:else}
              <ProblemNotice problem={step.problem} />
              {@render wait('connect')}
            {/if}
          {:else if step.id === 'password' && step.kind !== 'installed'}
            {@const refused = step.kind === 'refused'}
            {#if step.kind === 'problem'}
              <ProblemNotice problem={step.problem} />
              {@render wait('sign-in')}
            {/if}
            <form class="password" onsubmit={signIn}>
              <label for="server-password" class="visually-hidden">Password for {account}</label>
              <input
                id="server-password"
                type="password"
                autocomplete="current-password"
                placeholder="Password"
                bind:value={password}
                bind:this={field}
                data-asks
                aria-invalid={refused || undefined}
                aria-describedby="password-said password-help"
              />
              <button
                type="submit"
                class="action"
                disabled={!live || step.busy || left('sign-in') > 0}
                aria-busy={step.busy || undefined}
                aria-describedby={describedBy}
              >
                {refused ? 'Try again' : 'Sign in'}
              </button>
            </form>
            <p class="help" id="password-help">
              {#if refused}
                Check the user on the left too. Some servers only take keys: if so, sign in with a
                key on {machine} instead.
              {:else}
                It goes to {machine}, which uses it once to install its key. Nearhost doesn't keep
                it.
              {/if}
            </p>
            {#if refused}
              <button
                type="button"
                class="link"
                disabled={!live}
                aria-describedby={describedBy}
                onclick={() => connection.useKey()}
              >
                Use a key on {machine}
              </button>
            {/if}
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</section>

<style>
  .aside {
    display: flex;
    flex-direction: column;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
    overflow: hidden;
  }

  h2 {
    margin: 0;
    padding: 16px 18px;
    border-bottom: 1px solid var(--nh-line);
    font-size: 16px;
    font-weight: 600;
  }

  .idle {
    margin: 0;
    padding: 14px 18px;
    color: var(--nh-muted);
    line-height: 1.5;
  }

  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 18px;
    overflow-wrap: anywhere;
  }

  li + li {
    border-top: 1px solid var(--nh-line);
  }

  .line {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    line-height: 1.45;
  }

  .text {
    flex: 1;
    min-width: 0;
  }

  .icon {
    flex: none;
    width: 20px;
    height: 20px;
    fill: none;
    stroke-width: 1.5;
    stroke-linecap: round;
  }

  .done {
    stroke: var(--pwa-running);
  }

  .failed {
    stroke: var(--pwa-failed);
  }

  .ring {
    flex: none;
    box-sizing: border-box;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 2px solid var(--pwa-starting);
  }

  .spin {
    border-right-color: transparent;
    animation: spin 900ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }

  .mono {
    font-family: var(--nh-font-mono);
    font-size: 12px;
    color: var(--nh-muted);
  }

  .left {
    display: block;
    color: var(--nh-muted);
    font-size: 14px;
  }

  .note,
  .help,
  .wait {
    margin: 0;
    color: var(--nh-muted);
    font-size: 13px;
    line-height: 1.5;
  }

  .wait {
    color: var(--pwa-warn-body);
  }

  .password {
    display: flex;
    gap: 8px;
  }

  input {
    flex: 1;
    min-width: 0;
    height: 48px;
    padding: 0 14px;
    border-radius: var(--nh-radius-m);
    border: 1px solid var(--nh-line);
    background: var(--nh-ground);
    color: var(--nh-text);
    font: inherit;
  }

  input:focus-visible {
    outline: none;
    border-color: var(--nh-accent);
  }

  input[aria-invalid='true'] {
    border: 1.5px solid var(--pwa-failed);
  }

  .action {
    align-self: flex-start;
    min-height: 48px;
    padding: 0 18px;
    border: 0;
    border-radius: var(--nh-radius-m);
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: transform 150ms ease-out;
  }

  .link {
    align-self: flex-start;
    min-height: 44px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--nh-accent);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }

  .action:active:not(:disabled),
  .link:active:not(:disabled) {
    transform: scale(0.96);
  }

  .link:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .action:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .action:focus-visible,
  .link:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }
</style>
