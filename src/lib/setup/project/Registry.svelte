<script lang="ts">
  // The question of trusting the official preset registry, as a card above what was found.
  import type { Problem } from '#lib/api/types.js';
  import ProblemNotice from '../ProblemNotice.svelte';
  import { countdown } from '../wait.svelte.js';

  let {
    busy,
    disabled,
    problem,
    waitLeft = 0,
    onanswer,
  }: {
    busy: boolean;
    disabled: boolean;
    problem?: Problem;
    waitLeft?: number;
    onanswer: (answer: 'trust' | 'not-now' | 'never') => void;
  } = $props();
</script>

<section class="card" aria-labelledby="registry-title">
  <p class="title" id="registry-title">Use presets from the Nearhost registry?</p>
  <p class="text">
    They recognise frameworks and fill in the routes. Nearhost fetches them from GitHub.
  </p>
  <div class="buttons">
    <button type="button" class="yes" disabled={disabled || busy} onclick={() => onanswer('trust')}>
      Use them
    </button>
    <button type="button" disabled={disabled || busy} onclick={() => onanswer('not-now')}>
      Not now
    </button>
    <button type="button" disabled={disabled || busy} onclick={() => onanswer('never')}>
      Don't ask again
    </button>
  </div>
  {#if problem}<ProblemNotice {problem} />{/if}
  {#if waitLeft > 0}<p class="wait" role="status">Try again in {countdown(waitLeft)}.</p>{/if}
</section>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
    border-radius: var(--nh-radius-l);
  }

  p {
    margin: 0;
  }

  .title {
    font-weight: 600;
  }

  .text {
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.5;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  button {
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

  button.yes {
    border-color: var(--nh-accent);
    color: var(--nh-accent);
  }

  button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .wait {
    color: var(--pwa-warn-body);
    font-size: 14px;
  }
</style>
