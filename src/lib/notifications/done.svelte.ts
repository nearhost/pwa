// What the menu of a notification did last, said on the page with a way to undo it.
import type { LabelPart } from './payload.js';
import { changeSettings, failureText, type SettingsChange } from './push.svelte.js';

/** How long it stays, unless it has an Undo and the focus is in it. */
export const stays = 10_000;

export interface Done {
  parts: LabelPart[];
  undo?: SettingsChange;
}

let last = $state.raw<Done>();

export const done = {
  get last() {
    return last;
  },
};

export function sayDone(what: Done | undefined) {
  last = what;
}

/** Undoes it, and says so, or why not. */
export async function undoDone() {
  const undo = last?.undo;
  if (!undo) return;
  last = undefined;
  try {
    if (await changeSettings(undo)) last = { parts: [{ text: 'Undone.' }] };
  } catch (error) {
    last = { parts: [{ text: failureText(error) }], undo };
  }
}
