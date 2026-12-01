<script lang="ts">
  // Presets a trusted registry offers for the folder, each with a checkbox, and Enable.
  import type { Problem, SuggestedPreset } from '#lib/api/types.js';
  import ProblemNotice from '../ProblemNotice.svelte';
  import { countdown } from '../wait.svelte.js';

  let {
    presets,
    busy,
    disabled,
    problem,
    waitLeft = 0,
    onenable,
  }: {
    presets: SuggestedPreset[];
    busy: boolean;
    disabled: boolean;
    problem?: Problem;
    waitLeft?: number;
    onenable: (names: string[]) => void;
  } = $props();

  let chosen: string[] = $state([]);
  const names = $derived(chosen.filter((name) => presets.some((p) => p.name === name)));
</script>

<section class="card" aria-labelledby="suggested-title">
  <p class="title" id="suggested-title">Presets for this folder</p>
  <ul>
    {#each presets as preset (preset.name)}
      <li>
        <label>
          <input type="checkbox" value={preset.name} bind:group={chosen} />
          <span class="text">
            <span class="name">{preset.name}</span>
            <span class="registry">{preset.registry}</span>
            {#if preset.description}<span class="description">{preset.description}</span>{/if}
          </span>
        </label>
      </li>
    {/each}
  </ul>
  <button
    type="button"
    disabled={disabled || busy || names.length === 0}
    onclick={() => onenable(names)}
  >
    Enable
  </button>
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

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  label {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    min-height: 44px;
    padding: 8px 0;
    cursor: pointer;
  }

  input {
    flex: none;
    width: 22px;
    height: 22px;
    margin: 1px 0 0;
    accent-color: var(--nh-accent);
  }

  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .registry,
  .description {
    color: var(--nh-muted);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  button {
    align-self: flex-start;
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--nh-accent);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .wait {
    color: var(--pwa-warn-body);
    font-size: 14px;
  }
</style>
