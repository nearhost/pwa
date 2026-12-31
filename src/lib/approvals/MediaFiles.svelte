<script lang="ts">
  // The files an agent asks to show: the first few, then all of them, under the folder they share.
  // Each is a row of its own, all of it the agent's words, and one that wraps goes on further in
  // than any row starts, so no name can look like another row or like the app's own text.
  import { tick } from 'svelte';

  let { files, folder }: { files: string[]; folder?: string } = $props();

  /** How many are listed before Show more. */
  const few = 4;

  let all = $state(false);
  let list: HTMLUListElement | undefined = $state();
  const listed = $derived(all ? files : files.slice(0, few));

  // The button goes, so the focus moves on to the first file it brought.
  async function showAll() {
    all = true;
    await tick();
    (list?.children[few] as HTMLElement | undefined)?.focus();
  }
</script>

<div class="files" data-request-files>
  {#if folder !== undefined}
    <p data-folder>In <bdi>{folder}</bdi></p>
  {/if}
  <ul bind:this={list} aria-label="Files">
    {#each listed as file, i (i)}
      <li tabindex="-1"><bdi>{file}</bdi></li>
    {/each}
  </ul>
  {#if listed.length < files.length}
    <button type="button" onclick={showAll}>Show {files.length - listed.length} more</button>
  {/if}
</div>

<style>
  .files {
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-l);
    font-size: 14px;
  }

  /* What wraps is set in by the indent. */
  p,
  li {
    --indent: 20px;
    padding-left: calc(14px + var(--indent));
    text-indent: calc(-1 * var(--indent));
    overflow-wrap: anywhere;
  }

  p {
    margin: 0;
    padding-block: 12px;
    padding-right: 14px;
    border-bottom: 1px solid var(--nh-line);
    color: var(--nh-muted);
  }

  ul {
    margin: 0;
    padding: 5px 0;
    list-style: none;
  }

  li {
    padding-block: 9px;
    padding-right: 14px;
  }

  li:focus-visible {
    border-radius: var(--nh-radius-s);
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
  }

  li:focus:not(:focus-visible) {
    outline: none;
  }

  bdi {
    color: var(--nh-text);
    font-family: var(--nh-font-mono);
    font-size: 13px;
  }

  /* A path starts beside "In" and breaks where the line ends. */
  p bdi {
    word-break: break-all;
  }

  button {
    display: block;
    width: 100%;
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--nh-radius-l);
    background: none;
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
  }
</style>
