<script lang="ts">
  // A picture or a video as an element that fills its place, and what it tells: a video as a still,
  // or with the browser's controls. It never plays by itself.
  import { untrack } from 'svelte';
  import { hasDetails, hear, isSettled, letGo } from './element.js';
  import { lastPlace } from './layout.js';
  import type { Size } from './kept.js';

  // The time makes Safari draw a frame, which it otherwise does only once it plays.
  const firstFrame = 0.1;

  let {
    kind,
    src,
    alt = '',
    controls = false,
    from = firstFrame,
    ondetails,
    onprogress,
    onready,
    onfail,
    onundecodable,
    onplaying,
    onplace,
  }: {
    kind: 'image' | 'video';
    src: string;
    /** What it is called, safe to show; empty when that is said elsewhere. */
    alt?: string;
    controls?: boolean;
    /** Where a video starts, in s. */
    from?: number;
    ondetails: (details: { ratio: Size; length?: number }) => void;
    /** More of it came. */
    onprogress: () => void;
    /** Its request is done. */
    onready: () => void;
    /** With a MediaError's code, where there is one. */
    onfail: (code?: number) => void;
    /** It was read, but has nothing this browser can show. */
    onundecodable: () => void;
    /** Told as it starts and stops playing. */
    onplaying?: (on: boolean) => void;
    /** Where a video was as it failed. */
    onplace?: (at: number) => void;
  } = $props();

  // Its element is gone before it could say so.
  let isPlaying = false;
  function plays(on: boolean) {
    isPlaying = on;
    onplaying?.(on);
  }
  // The arrow keys seek in a video that has the keyboard. Chromium does so by itself; Safari only
  // on the slider of its controls. So it is done here when the key has changed nothing.
  function seek(e: KeyboardEvent) {
    const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!way || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const node = e.currentTarget as HTMLVideoElement;
    const { currentTime, volume, duration, paused } = node;
    setTimeout(() => {
      const moved = Math.abs(node.currentTime - currentTime);
      if (!hasDetails(node) || node.volume !== volume || moved > (paused ? 0 : 0.1)) return;
      const to = currentTime + way * Math.min(5, duration / 10);
      node.currentTime = Math.max(0, Math.min(to, lastPlace(duration)));
    });
  }
  const stops = () => () => {
    if (isPlaying) plays(false);
  };
</script>

{#key src}
  {@const start = untrack(() => from)}
  {#if kind === 'image'}
    <img
      {src}
      {alt}
      decoding="async"
      {@attach letGo}
      onload={(e) => {
        if (!e.currentTarget.isConnected) return;
        const { naturalWidth, naturalHeight } = e.currentTarget as HTMLImageElement;
        ondetails({ ratio: { width: naturalWidth, height: naturalHeight } });
        onready();
      }}
      onerror={(e) => e.currentTarget.isConnected && onfail()}
    />
  {:else}
    <video
      src={`${src}#t=${start}`}
      preload="metadata"
      muted={!controls}
      {controls}
      playsinline
      aria-label={alt || undefined}
      {@attach letGo}
      {@attach stops}
      onkeydown={controls ? seek : undefined}
      onloadedmetadata={(e) => {
        if (!e.currentTarget.isConnected) return;
        const { videoWidth, videoHeight, duration } = e.currentTarget;
        // A picture it can't decode, beside a sound that it can, is no error to it.
        if (videoWidth === 0) return onundecodable();
        ondetails({ ratio: { width: videoWidth, height: videoHeight }, length: duration });
      }}
      {onprogress}
      onloadeddata={(e) => isSettled(e.currentTarget) && onready()}
      onseeked={(e) => isSettled(e.currentTarget) && onready()}
      onsuspend={(e) => isSettled(e.currentTarget) && onready()}
      onplay={(e) => {
        hear(e.currentTarget);
        plays(true);
      }}
      onpause={(e) => e.currentTarget.isConnected && plays(false)}
      onerror={(e) => {
        const { isConnected, error, currentTime, duration } = e.currentTarget as HTMLVideoElement;
        if (!isConnected) return;
        if (duration > 0) onplace?.(Math.min(currentTime, lastPlace(duration)));
        onfail(error?.code);
      }}
    ></video>
  {/if}
{/key}

<style>
  /* Out of the flow, so that the file's own size never stretches its place, and all of it there. */
  img,
  video {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: var(--fit, contain);
  }
</style>
