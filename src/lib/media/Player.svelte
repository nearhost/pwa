<script module lang="ts">
  /** Where a sound that failed is to be once it is loaded again. */
  export interface Place {
    /** In s. */
    at: number;
    /** Whether it is to play, and since when that is so, in ms: it does so only for a while. */
    playing: boolean;
    since: number;
  }

  // How long after it failed a sound may play on by itself, in ms: later it would startle.
  const playsOnFor = 10_000;
</script>

<script lang="ts">
  // A sound with its play button, how far it is and how long it lasts. It loads nothing until it
  // may, but plays at once when asked to.
  import { flushSync, onDestroy, untrack } from 'svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import { hasDetails, hear, isQuiet, isSettled, letGo } from './element.js';
  import { clock, lastPlace } from './layout.js';

  let {
    src,
    name,
    load,
    from,
    onprogress,
    onready,
    onfail,
    onplace,
    onsound,
  }: {
    src: string;
    /** What the sound is called, safe to show. */
    name: string;
    /** Whether to load its details, which say how long it is. */
    load: boolean;
    /** Where it was as it failed, when this is another go at it. */
    from?: Place;
    onprogress?: () => void;
    onready: () => void;
    onfail: (code?: number) => void;
    /** Told as it fails, and of what is done with it from then until it is loaded again. */
    onplace: (place: Place) => void;
    /** Told as it starts and stops playing. */
    onsound?: (on: boolean) => void;
  } = $props();

  let audio = $state<HTMLAudioElement>();
  let input: HTMLInputElement;
  let asked = $state(false);
  let isPlaying = $state(false);
  // Where it was, as this one starts: what comes after is this one's own.
  const was = untrack(() => from);
  let at = $state(was?.at ?? 0);
  let length = $state<number>();

  const lasts = $derived(clock(length));
  // As far as it can be set is the end to whoever set it.
  const now = $derived(
    length !== undefined && at > 0 && at + 0.01 >= lastPlace(length)
      ? lasts
      : clock(Math.min(Math.floor(at + 0.01), Math.round(length ?? Infinity))),
  );

  // The slider can be there only once its max is, and so it is set after that.
  const most = $derived(lasts ? length! : 1);
  const step = $derived(Math.max(0.1, (length ?? 0) / 100));
  $effect(() => {
    void [most, step];
    input.value = String(at);
  });

  // Once it has failed it is there only until it is loaded again, to be as this says.
  let next: Place | undefined;
  function decide(change: Partial<Place>) {
    if (next) onplace((next = { ...next, ...change }));
  }
  // Whether it has been set to where it was: Safari says that it stops loading
  // before it says that its details are here.
  let sent = !was;
  // It plays on by itself, and isn't there yet.
  let resuming = false;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  function settle() {
    resuming = false;
    clearTimeout(giveUp);
  }
  // At once, so that the button is for pausing it while it loads.
  function resume(node: HTMLAudioElement) {
    if (!was?.playing || asked) return;
    const left = was.since + playsOnFor - Date.now();
    // Not over another that was started since.
    if (left <= 0 || !isQuiet()) return;
    asked = resuming = true;
    giveUp = setTimeout(() => node.pause(), left);
    // A browser may refuse, as no tap asked for it.
    node.play().catch(() => {});
    // Known now, and told only later: until then a press of the button would play it, not pause it.
    isPlaying = !node.paused;
  }

  function toggle() {
    settle();
    const playing = !isPlaying;
    decide({ playing, since: Date.now() });
    if (!playing) {
      audio?.pause();
      isPlaying = false;
      return;
    }
    // In this same tap, which is what lets it play.
    flushSync(() => (asked = true));
    // Refused or broken off: the button says that it isn't playing, and an error has its own event.
    audio?.play().catch(() => {});
    // Its event comes later, and another press may come before that.
    isPlaying = !!audio && !audio.paused;
  }

  function goTo(place: number) {
    at = Math.min(place, lastPlace(length ?? 0));
    if (audio) audio.currentTime = at;
    decide({ at });
  }

  // The arrow keys do on the button what they do on the slider, so all of the player seeks.
  function seek(e: KeyboardEvent) {
    const by = { ArrowLeft: -step, ArrowRight: step }[e.key];
    if (!by || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    if (lasts) goTo(Math.max(0, at + by));
  }

  function sounds(on: boolean) {
    isPlaying = on;
    if (on && audio) hear(audio);
    onsound?.(on);
  }
  // Its element is gone before it could say so.
  onDestroy(() => {
    clearTimeout(giveUp);
    if (isPlaying) onsound?.(false);
  });
</script>

<div class="player" data-player>
  <button
    type="button"
    aria-label={`${isPlaying ? 'Pause' : 'Play'} ${name}`}
    onclick={toggle}
    onkeydown={seek}
  >
    <Icon name={isPlaying ? 'pause' : 'start'} size={22} />
  </button>
  <input
    type="range"
    aria-label={`Position in ${name}`}
    aria-valuetext={lasts ? `${now} of ${lasts}` : now}
    min="0"
    max={most}
    {step}
    bind:this={input}
    style:--at={lasts ? `${(at / length!) * 100}%` : '0%'}
    disabled={!lasts}
    oninput={(e) => {
      goTo(Number(e.currentTarget.value));
      // Where it went, even when that is where it was.
      e.currentTarget.value = String(at);
    }}
  />
  <span class="time">{now}{lasts && ` / ${lasts}`}</span>
  {#if load || asked}
    <audio
      {src}
      preload="metadata"
      bind:this={audio}
      {@attach letGo}
      {@attach (node) => untrack(() => resume(node))}
      {onprogress}
      onloadedmetadata={(e) => {
        if (!hasDetails(e.currentTarget)) return;
        length = e.currentTarget.duration;
        // The timer may be late, as after a sleep.
        if (resuming && Date.now() >= was!.since + playsOnFor) e.currentTarget.pause();
        settle();
        if (was) goTo(at);
        sent = true;
        if (isSettled(e.currentTarget)) onready();
      }}
      ondurationchange={(e) => (length = e.currentTarget.duration)}
      ontimeupdate={(e) => {
        // A pause says it too, before there is anything.
        if (hasDetails(e.currentTarget)) at = e.currentTarget.currentTime;
      }}
      onseeked={(e) => isSettled(e.currentTarget) && onready()}
      onsuspend={(e) => sent && isSettled(e.currentTarget) && onready()}
      onplay={(e) => !e.currentTarget.paused && sounds(true)}
      onpause={(e) => e.currentTarget.isConnected && sounds(false)}
      onerror={(e) => {
        const { isConnected, error, paused } = e.currentTarget as HTMLAudioElement;
        if (!isConnected) return;
        const since = resuming ? was!.since : Date.now();
        settle();
        onplace((next = { at, playing: !paused, since }));
        onfail(error?.code);
      }}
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
