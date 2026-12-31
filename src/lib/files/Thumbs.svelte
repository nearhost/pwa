<script lang="ts">
  // A collection's first files as a row of small pictures, as many as there is room for up to four,
  // then the number of the rest. It takes the width it is given. A picture loads once it is near
  // the screen, since the files may be large and come over SSH. The files are named elsewhere, so
  // assistive technology skips all of it.
  import Icon from '#lib/ui/Icon.svelte';
  import { mediaSrc, type Collection } from './model.js';

  let { collection }: { collection: Collection } = $props();

  // The sizes below, in px. Small ones shrink a little to make room for one more.
  const least = 48;
  const wide = 107;
  const last = 60;
  const gap = 6;

  let width = $state(0);
  const roomy = $derived(width >= 4 * (wide + gap) + last);
  const count = $derived(collection.Files.length);
  // A place each for up to four files, and one for the number when there are more.
  const places = $derived(roomy ? 5 : Math.max(2, Math.floor((width + gap) / (least + gap))));
  const shown = $derived(count <= Math.min(places, 4) ? count : Math.min(places - 1, 4));

  // An <img> waits by itself (loading="lazy"); a <video> has no such thing.
  let near = $state(false);
  function whenNear(node: HTMLElement) {
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        near = true;
        observer.disconnect();
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }
</script>

<span class="thumbs" class:roomy aria-hidden="true" bind:clientWidth={width} {@attach whenNear}>
  {#each collection.Files.slice(0, shown) as file, i (i)}
    <span class="thumb" data-thumb>
      {#if file.Kind === 'image'}
        <img src={mediaSrc(collection, i + 1)} alt="" loading="lazy" decoding="async" />
      {:else if file.Kind === 'video'}
        {#if near}
          <!-- The time makes Safari draw a frame, which it otherwise does only once it plays. -->
          <video src={`${mediaSrc(collection, i + 1)}#t=0.1`} preload="metadata" muted playsinline
          ></video>
        {/if}
      {:else}
        <Icon name="audio" size={24} />
      {/if}
    </span>
  {/each}
  {#if count > shown}<span class="more">+{count - shown}</span>{/if}
</span>

<style>
  .thumbs {
    flex: 1;
    display: flex;
    gap: 6px;
    min-width: 0;
  }

  .thumb,
  .more {
    flex: 0 1 56px;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    aspect-ratio: 1;
    border-radius: var(--nh-radius-s);
    background: var(--nh-raised);
  }

  .thumb {
    position: relative;
    overflow: hidden;
    color: var(--nh-muted);
  }

  /* Over the picture, so that one the colour of the page still has an edge. */
  .thumb::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 1px solid var(--pwa-picture-line);
    border-radius: inherit;
  }

  .roomy .thumb {
    flex: none;
    width: 107px;
    height: 60px;
    aspect-ratio: auto;
  }

  .roomy .more {
    flex: none;
    width: 60px;
  }

  /* Out of the flow, so that a picture's own size never stretches its place. */
  img,
  video {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .more {
    color: var(--nh-text);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
</style>
