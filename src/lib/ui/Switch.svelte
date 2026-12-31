<script lang="ts">
  // A switch with its label, the whole row of which is the button. A switch that can't be used now
  // is aria-disabled, not disabled, so it keeps the focus. Under the label goes what the switch
  // needs said (children), outside the button's name.
  import type { Snippet } from 'svelte';

  let {
    label,
    on,
    onchange,
    disabled = false,
    describedby,
    children,
  }: {
    label: string;
    on: boolean;
    onchange: (on: boolean) => void;
    disabled?: boolean;
    /** The id of what says why it is disabled. */
    describedby?: string;
    children?: Snippet;
  } = $props();
</script>

<div class="switch">
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-disabled={disabled}
    aria-describedby={describedby}
    onclick={() => {
      if (!disabled) onchange(!on);
    }}
  >
    <span class="label">{label}</span>
    <span class="track" aria-hidden="true"><span class="thumb"></span></span>
  </button>
  {@render children?.()}
</div>

<style>
  button {
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    min-height: 52px;
    padding: 8px 18px;
    border: 0;
    border-radius: var(--nh-radius-l);
    background: none;
    color: var(--nh-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .track {
    flex: none;
    box-sizing: border-box;
    width: 46px;
    height: 28px;
    padding: 3px;
    border: 1px solid var(--nh-faint);
    border-radius: 14px;
    transition: background-color 150ms ease-out;
  }

  .thumb {
    display: block;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--nh-faint);
    transition: transform 150ms ease-out;
  }

  [aria-checked='true'] .track {
    border-color: var(--nh-accent);
    background: var(--nh-accent);
  }

  [aria-checked='true'] .thumb {
    background: var(--nh-accent-ink);
    transform: translateX(18px);
  }

  [aria-disabled='true'] {
    cursor: default;
    opacity: 0.55;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
  }

  /* Forced colours draw no backgrounds: the thumb's place and edge still tell. */
  @media (forced-colors: active) {
    .thumb {
      background: ButtonText;
    }
  }

  @media (max-width: 599px) {
    button {
      padding: 8px 14px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .track,
    .thumb {
      transition: none;
    }
  }
</style>
