<script lang="ts">
  // A label with each name in it set apart, so that one written from right to left leaves the rest
  // in its place.
  import type { LabelPart } from './payload.js';

  let { parts }: { parts: LabelPart[] } = $props();
</script>

{#each parts as p, i (i)}{#if p.name}<bdi>{p.text}</bdi>{:else}{p.text}{/if}{/each}
