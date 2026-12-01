<script lang="ts">
  // Advice about the project's setup: shown, never applied. A snippet is a block to copy.
  import type { Advisory } from '#lib/api/types.js';

  let { advice }: { advice: Advisory[] } = $props();

  let copied = $state(-1);
  let failed = $state(-1);
  const blocks: HTMLElement[] = $state([]);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy(i: number, text: string) {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(text);
      copied = i;
      failed = -1;
    } catch {
      // No clipboard here: select the text so the user can copy it.
      failed = i;
      copied = -1;
      const range = document.createRange();
      range.selectNodeContents(blocks[i]);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    timer = setTimeout(() => {
      copied = -1;
      failed = -1;
    }, 2000);
  }
</script>

<section class="card" aria-labelledby="advice-title">
  <p class="title" id="advice-title">Advice</p>
  <ul>
    {#each advice as item, i (i)}
      <li data-advice={item.code}>
        <p class="message">{item.message}</p>
        {#if item.snippet}
          <div class="snippet">
            <pre bind:this={blocks[i]}><code>{item.snippet}</code></pre>
            <button type="button" onclick={() => copy(i, item.snippet ?? '')}>
              {copied === i ? 'Copied' : 'Copy'}
            </button>
            {#if failed === i}
              <span class="status" role="status">Couldn't copy. The text is selected.</span>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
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
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .message {
    font-size: 14px;
    line-height: 1.5;
    color: var(--nh-body);
    overflow-wrap: anywhere;
  }

  .snippet {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px;
  }

  pre {
    flex: 1 1 200px;
    min-width: 0;
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--nh-radius-m);
    background: var(--nh-raised);
    font-family: var(--nh-font-mono);
    font-size: 13px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  code {
    font-family: inherit;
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

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .status {
    flex-basis: 100%;
    color: var(--nh-muted);
    font-size: 14px;
  }
</style>
