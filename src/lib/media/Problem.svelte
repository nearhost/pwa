<script lang="ts">
  // What a file's place says when it can't be shown. It fills the place, whatever its size.
  import Icon from '#lib/ui/Icon.svelte';
  import type { failureText } from './problems.js';

  let { says, onretry }: { says: ReturnType<typeof failureText>; onretry: () => void } = $props();
</script>

<!-- Focus comes here when what had it is gone and there is nothing to press. -->
<div class="problem" role="group" aria-label={says.title} tabindex="-1" data-problem>
  <div class="says">
    <span class="icon"><Icon name="warning" size={22} /></span>
    <p class="title">{says.title}</p>
    {#if says.hint}<p>{says.hint}</p>{/if}
    {#if says.retry}<button type="button" onclick={onretry}>Try again</button>{/if}
  </div>
</div>

<style>
  .problem {
    container-type: size;
    width: 100%;
    height: 100%;
    border: 1px dashed var(--nh-faint);
    border-radius: inherit;
  }

  .says {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: 6px;
    height: 100%;
    padding: 16px;
    overflow-y: auto;
    color: var(--nh-muted);
    font-size: 14px;
    text-align: center;
  }

  .icon {
    display: flex;
  }

  p {
    margin: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .title {
    color: var(--nh-text);
    font-weight: 600;
  }

  button {
    flex: none;
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  button:hover {
    background: var(--nh-raised);
  }

  button:active {
    transform: scale(0.96);
  }

  .problem:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  /* In a small place, such as a sound's on a phone, the words need the room. */
  @container (max-height: 160px) or ((max-height: 210px) and (max-width: 240px)) {
    .icon {
      display: none;
    }

    .says {
      gap: 4px;
      padding: 6px 12px;
    }
  }

  /* Too low for the words, what to ask for and the button: the button goes beside the other two. */
  @container (max-height: 120px) {
    .says:has(p + p + button) {
      display: grid;
      grid-template-columns: 1fr auto;
      align-content: safe center;
      gap: 0 12px;
      line-height: 1.35;
      text-align: start;
    }

    .says:has(p + p + button) button {
      grid-area: 1 / 2 / span 2;
      align-self: center;
    }
  }
</style>
