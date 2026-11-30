<script lang="ts">
  // The Folder field: a monospace input that suggests the folders in the folder typed on the
  // chosen machine (a combobox: the arrow keys move through them, Enter or a tap chooses one).
  // Choosing one, Enter, or leaving the field asks the form to look at the folder. Why a folder
  // can't be listed shows once under the field, as does a problem of the form's about the folder.
  import type { Problem } from '#lib/api/types.js';
  import ProblemNotice from '../ProblemNotice.svelte';
  import { countdown } from '../wait.svelte.js';
  import type { FolderList } from './folders.svelte.js';

  let {
    list,
    machine,
    problem,
    waitLeft = 0,
    disabled = false,
    describedby,
    ontype,
    ondetect,
  }: {
    list: FolderList;
    /** The machine the folders are on, as the list is named. */
    machine: string;
    /** The form's problem about the folder (looking at it or saving it), shown under the field. */
    problem?: Problem;
    /** Seconds before what refused with problem may be sent again. */
    waitLeft?: number;
    disabled?: boolean;
    /** The id of what says why the folder isn't looked at now (the connection's reason). */
    describedby?: string;
    /** The text changed: what the form said about the folder is about another one now. */
    ontype?: () => void;
    /** Look at the folder text; force when the user asked (Enter), not on leaving the field. */
    ondetect: (text: string, force: boolean) => void;
  } = $props();

  let focused = $state(false);
  let closed = $state(false);
  let active = $state(-1);

  const suggestions = $derived(list.suggestions);
  const open = $derived(
    focused &&
      !closed &&
      suggestions.length > 0 &&
      !(suggestions.length === 1 && suggestions[0] === list.text),
  );
  const shown = $derived(problem ?? list.problem);
  const left = $derived(problem ? waitLeft : list.wait.left);

  function choose(text: string) {
    if (text !== list.text) ontype?.();
    list.type(text);
    closed = true;
    active = -1;
    ondetect(text, false);
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();
      closed = false;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + suggestions.length + 1) % (suggestions.length + 1);
      if (active === suggestions.length) active = -1;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (open && active >= 0) choose(suggestions[active]);
      else {
        closed = true;
        ondetect(list.text, true);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      closed = true;
      active = -1;
    }
  }
</script>

<div class="field">
  <label for="project-folder">Folder</label>
  <input
    id="project-folder"
    class="mono"
    role="combobox"
    aria-autocomplete="list"
    aria-expanded={open}
    aria-controls="project-folders"
    aria-activedescendant={open && active >= 0 ? `project-folder-${active}` : undefined}
    aria-invalid={shown ? true : undefined}
    aria-describedby={[shown ? 'project-folder-problem' : undefined, describedby]
      .filter(Boolean)
      .join(' ') || undefined}
    value={list.text}
    {disabled}
    placeholder="~/Code/project"
    autocomplete="off"
    autocapitalize="none"
    spellcheck="false"
    oninput={(event) => {
      closed = false;
      active = -1;
      list.type(event.currentTarget.value);
      ontype?.();
    }}
    onkeydown={keydown}
    onfocus={() => (focused = true)}
    onblur={() => {
      focused = false;
      active = -1;
      closed = false;
      ondetect(list.text, false);
    }}
  />
  <ul id="project-folders" role="listbox" aria-label={`Folders on ${machine}`} hidden={!open}>
    {#if open}
      {#each suggestions as folder, i (folder)}
        <!-- The combobox's keys choose an option, so a tap is the option's only handler. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={`project-folder-${i}`}
          role="option"
          aria-selected={i === active}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => choose(folder)}
        >
          {folder}
        </li>
      {/each}
    {/if}
  </ul>
  {#if shown}
    <div id="project-folder-problem">
      <ProblemNotice problem={shown} field="path" />
      {#if left > 0}<p class="wait" role="status">Try again in {countdown(left)}.</p>{/if}
      {#if list.down && shown === list.problem}
        <button type="button" class="again" onclick={() => list.retry()}>Try again</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  label {
    font-weight: 600;
  }

  input {
    height: 48px;
    padding: 0 14px;
    border-radius: var(--nh-radius-m);
    border: 1px solid var(--nh-line);
    background: var(--nh-surface);
    color: var(--nh-text);
    font-family: var(--nh-font-mono);
    font-size: 15px;
    min-width: 0;
  }

  input:focus-visible {
    outline: none;
    border-color: var(--nh-accent);
  }

  input[aria-invalid='true'] {
    border: 1.5px solid var(--pwa-failed);
  }

  ul {
    margin: 0;
    padding: 4px;
    list-style: none;
    max-height: 264px;
    overflow-y: auto;
    border-radius: var(--nh-radius-m);
    border: 1px solid var(--nh-line);
    background: var(--nh-surface);
  }

  ul[hidden] {
    display: none;
  }

  li {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 0 10px;
    border-radius: 6px;
    color: var(--nh-text);
    font-family: var(--nh-font-mono);
    font-size: 14px;
    overflow-wrap: anywhere;
    cursor: pointer;
    transition: background-color 150ms ease-out;
  }

  li[aria-selected='true'],
  li:hover {
    background: var(--nh-raised);
  }

  .again {
    min-height: 44px;
    margin-top: 8px;
    padding: 0 16px;
    border: 1px solid var(--nh-line);
    border-radius: var(--nh-radius-m);
    background: var(--nh-surface);
    color: var(--nh-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .again:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .wait {
    margin: 6px 0 0;
    color: var(--pwa-warn-body);
    font-size: 14px;
  }
</style>
