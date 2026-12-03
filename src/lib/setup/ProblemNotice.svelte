<script lang="ts">
  // A problem from the core as a form shows it: the title, the detail, the lines the core quotes
  // and the steps that fix it (text, or a command to copy by eye). Next to the field it is about,
  // or at the top of the form.
  import type { Snippet } from 'svelte';
  import type { Problem } from '#lib/api/types.js';

  // A title snippet says it in the form's own words, in place of the core's title.
  let { problem, field, title }: { problem: Problem; field?: string; title?: Snippet } = $props();
</script>

<div class="problem" role="alert" data-problem={problem.code} data-field={field}>
  <p class="title">
    {#if title}{@render title()}{:else}{problem.title}{/if}
  </p>
  {#if problem.detail}<p class="detail">{problem.detail}</p>{/if}
  {#if problem.verbatim?.length}
    <pre class="verbatim">{problem.verbatim.join('\n')}</pre>
  {/if}
  {#if problem.fix?.length}
    <ol class="fix">
      {#each problem.fix as step, i (i)}
        <li>
          {#if step.text}<span>{step.text}</span>{/if}
          {#if step.command}<code>{step.command}</code>{/if}
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .problem {
    padding: 12px 14px;
    border: 1px solid var(--pwa-failed-line);
    border-radius: var(--nh-radius-m);
    color: var(--nh-body);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  p {
    margin: 0;
  }

  .title {
    color: var(--pwa-failed);
    font-weight: 600;
  }

  .detail {
    margin-top: 4px;
  }

  .verbatim,
  code {
    font-family: var(--nh-font-mono);
    font-size: 13px;
  }

  .verbatim {
    margin: 8px 0 0;
    white-space: pre-wrap;
  }

  .fix {
    margin: 8px 0 0;
    padding-left: 20px;
  }

  .fix li + li {
    margin-top: 4px;
  }

  code {
    display: block;
    margin-top: 2px;
    user-select: all;
  }
</style>
