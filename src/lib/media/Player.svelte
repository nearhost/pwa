<script lang="ts">
  // A sound with its play button, how far it is and how long it lasts. It loads nothing until it
  // may, but plays at once when asked to.
  import { flushSync, onDestroy } from 'svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import { hasDetails, hear, letGo } from './element.js';
  import { clock } from './layout.js';

  let {
    src,
    name,
    load,
    onprogress,
    onready,
    onfail,
    onsound,
  }: {
    src: string;
    /** What the sound is called, safe to show. */
    name: string;
    /** Whether to load its details, which say how long it is. */
    load: boolean;
    onprogress?: () => void;
    onready: () => void;
    onfail: (code?: number) => void;
    /** Told as it starts and stops playing. */
    onsound?: (on: boolean) => void;
  } = $props();

  let audio = $state<HTMLAudioElement>();
  let asked = $state(false);
  let playing = $state(false);
  let at = $state(0);
  let length = $state<number>();

  const lasts = $derived(clock(length));
  const now = $derived(clock(Math.min(Math.floor(at + 0.01), Math.round(length ?? Infinity))));

  function toggle() {
    if (playing) return audio?.pause();
    // In this same tap, which is what lets it play.
    flushSync(() => (asked = true));
    // Refused or broken off: the button says that it isn't playing, and an error has its own event.
    audio?.play().catch(() => {});
  }

  function sounds(on: boolean) {
    playing = on;
    if (on && audio) hear(audio);
    onsound?.(on);
  }
  // Its element is gone before it could say so.
  onDestroy(() => {
    if (playing) onsound?.(false);
  });
</script>

<div class="player">
  <button type="button" aria-label={`${playing ? 'Pause' : 'Play'} ${name}`} onclick={toggle}>
    <Icon name={playing ? 'pause' : 'start'} size={22} />
  </button>
  <input
    type="range"
    aria-label={`Position in ${name}`}
    aria-valuetext={lasts ? `${now} of ${lasts}` : now}
    min="0"
    max={lasts ? length : 1}
    step={Math.max(0.1, (length ?? 0) / 100)}
    value={at}
    style:--at={lasts ? `${(at / length!) * 100}%` : '0%'}
    disabled={!lasts}
    oninput={(e) => {
      at = Number(e.currentTarget.value);
      if (audio) audio.currentTime = at;
    }}
  />
  <span class="time">{now}{lasts && ` / ${lasts}`}</span>
  {#if load || asked}
    <audio
      {src}
      preload="metadata"
      bind:this={audio}
      {@attach letGo}
      {onprogress}
      onloadedmetadata={(e) => {
        if (!hasDetails(e.currentTarget)) return;
        length = e.currentTarget.duration;
        onready();
      }}
      ondurationchange={(e) => (length = e.currentTarget.duration)}
      ontimeupdate={(e) => (at = e.currentTarget.currentTime)}
      onsuspend={(e) => hasDetails(e.currentTarget) && onready()}
      onplay={() => sounds(true)}
      onpause={(e) => e.currentTarget.isConnected && sounds(false)}
      onerror={(e) =>
        e.currentTarget.isConnected && onfail((e.currentTarget as HTMLAudioElement).error?.code)}
    ></audio>
  {/if}
</div>

<style>
  .player {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 0 20px;
  }

  button {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    border: 0;
    border-radius: 999px;
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
    cursor: pointer;
    transition: transform 150ms ease-out;
  }

  button:active {
    transform: scale(0.96);
  }

  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  /* A thin line in a place high enough for a finger. */
  input {
    flex: 1;
    appearance: none;
    min-width: 0;
    height: 44px;
    margin: 0;
    border-radius: var(--nh-radius-s);
    background: linear-gradient(to right, var(--nh-accent) var(--at), var(--nh-line) var(--at))
      center / 100% 4px no-repeat;
    cursor: pointer;
  }

  input:disabled {
    cursor: default;
  }

  input::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 999px;
    background: var(--nh-accent);
  }

  input::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 999px;
    background: var(--nh-accent);
  }

  /* Not moved yet, it is the canvas's plain line. */
  input:disabled::-webkit-slider-thumb {
    visibility: hidden;
  }

  input:disabled::-moz-range-thumb {
    visibility: hidden;
  }

  .time {
    flex: none;
    color: var(--nh-muted);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
</style>
