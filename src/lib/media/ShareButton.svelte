<script lang="ts">
  // Passes the file itself to the device's share sheet. It has to be fetched first, which may take
  // longer than the browser lets a tap count: then another tap shares it. There for one file.
  import { onDestroy } from 'svelte';
  import Icon from '#lib/ui/Icon.svelte';
  import type { MediaFile } from '#lib/files/model.js';
  import { failureOf, failureText } from './problems.js';
  import { mostToShare, refused, sharesFile, tooLarge, typeOf } from './share.js';

  let {
    file,
    src,
    server,
    connected,
    onsay,
  }: {
    file: MediaFile;
    src: string;
    /** The machine the file is on, and whether it can be read now. */
    server: string;
    connected: boolean;
    /** Told why it wasn't shared; empty as it is tried again. */
    onsay: (why: string) => void;
  } = $props();

  let doing = $state<'nothing' | 'getting' | 'sharing'>('nothing');
  // Here, and waiting for another tap.
  let ready = $state.raw<File>();
  const label = $derived(doing === 'getting' ? 'Getting the file…' : ready ? 'Share now' : '');

  let gone = false;
  let asking: AbortController | undefined;
  onDestroy(() => {
    gone = true;
    asking?.abort();
  });

  async function get(): Promise<File | undefined> {
    asking = new AbortController();
    let status: number | undefined;
    try {
      const answer = await fetch(src, { signal: asking.signal });
      status = answer.status;
      if (answer.ok) {
        if (Number(answer.headers.get('Content-Length')) > mostToShare) {
          asking.abort();
          onsay(tooLarge);
          return undefined;
        }
        const body = await answer.blob();
        return new File([body], file.Name, { type: typeOf(file.Name) || body.type });
      }
    } catch {
      // It broke off, as an unread file does below.
      if (status === 200) status = undefined;
    }
    if (!gone) onsay(failureText(failureOf(status, connected), file.Kind, server).title);
    return undefined;
  }

  async function share() {
    if (doing !== 'nothing') return;
    onsay('');
    const again = ready;
    if (!again) doing = 'getting';
    const shared = again ?? (await get());
    if (gone) return;
    doing = shared ? 'sharing' : 'nothing';
    if (!shared) return;
    ready = undefined;
    try {
      await navigator.share({ files: [shared] });
    } catch (error) {
      const why = error instanceof DOMException ? error.name : '';
      // The download outlasted the tap. Right after one, it is a no.
      if (why === 'NotAllowedError' && !again) ready = shared;
      // Closing the share sheet is no failure.
      else if (why !== 'AbortError' && !gone) onsay(refused);
    }
    doing = 'nothing';
  }
</script>

{#if sharesFile(file.Name)}
  <button
    type="button"
    class:worded={label}
    aria-label={label ? undefined : 'Share'}
    aria-disabled={doing === 'getting'}
    onclick={share}
  >
    {#if label}{label}{:else}<Icon name="share" size={20} stroke={2} />{/if}
  </button>
  <span class="visually-hidden" role="status">{label}</span>
{/if}

<style>
  button {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: var(--nh-radius-m);
    background: none;
    color: var(--nh-text);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  .worded {
    padding: 0 12px;
    background: var(--nh-raised);
  }

  button[aria-disabled='true'] {
    color: var(--nh-muted);
    cursor: default;
  }

  button:hover {
    background: var(--nh-raised);
  }

  button:active:not([aria-disabled='true']) {
    transform: scale(0.96);
  }

  button:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }
</style>
