<script lang="ts">
  // A collection's first files as a row of small pictures, as many as there is room for up to four,
  // then the number of the rest. It takes the width it is given. A picture loads once it is near
  // the screen, since the files may be large and come over SSH, and one that fails leaves an icon.
  // The files are named elsewhere, so assistive technology skips all of it.
  import { onMount, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { whereOf } from '#lib/documents/model.js';
  import { appState, followStream } from '#lib/state.svelte.js';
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

  // Each file by its address, which no other has: its number is in it, and so is when the set was
  // shown, so one shown again in another order starts with new pictures.
  const tiles = $derived(
    collection.Files.slice(0, shown).map((file, i) => ({
      kind: file.Kind,
      src: mediaSrc(collection, i + 1),
    })),
  );

  // An <img> waits by itself (loading="lazy"); a <video> has no such thing. The videos
  // taken are those the row has been near with. One stays as the row leaves the screen, but a new
  // address waits until the row is near again.
  let near = $state(false);
  const taken = new SvelteSet<string>();
  $effect(() => {
    if (near) for (const { kind, src } of tiles) if (kind === 'video') taken.add(src);
  });
  function whenNear(node: HTMLElement) {
    const observer = new IntersectionObserver(
      (entries) => (near = entries.at(-1)?.isIntersecting ?? false),
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }

  // The addresses that failed, as all do while the set's server is away: they are tried again once
  // it is back, and once the app is back with the core. A set shown again has new ones.
  const failed = new SvelteSet<string>();
  const connected = $derived(
    whereOf(collection.Server, '') === '' ||
      appState.state?.servers?.[collection.Server]?.status === 'connected',
  );
  function retry() {
    // A video that failed waits for the row as a new one does.
    if (!near) for (const src of failed) taken.delete(src);
    failed.clear();
  }
  let was = false;
  $effect(() => {
    if (connected && !was) untrack(retry);
    was = connected;
  });
  // The stream says so even when the app was only out of view, where the connection says live
  // throughout.
  onMount(() =>
    followStream((why) => {
      if (why === 'attached' && connected) retry();
    }),
  );

  const icons = { image: 'frame', video: 'start', audio: 'audio' } as const;
</script>

<span class="thumbs" class:roomy aria-hidden="true" bind:clientWidth={width} {@attach whenNear}>
  {#each tiles as { kind, src } (src)}
    <span class="thumb" data-thumb>
      {#if kind === 'audio' || failed.has(src)}
        <Icon name={icons[kind]} size={24} />
      {:else if kind === 'image'}
        <img {src} alt="" loading="lazy" decoding="async" onerror={() => failed.add(src)} />
      {:else if taken.has(src)}
        <!-- The time makes Safari draw a frame, which it otherwise does only once it plays. -->
        <video
          src={`${src}#t=0.1`}
          preload="metadata"
          muted
          playsinline
          onerror={() => failed.add(src)}
        ></video>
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
