// What this device's settings leave out, and the words for it: the rows of Nearhost's own events
// it turns off, and the senders it mutes. A sender is told from another by its kind as well as its
// name, so a token and a machine called the same are two. It touches no DOM.
import type { PushMute, PushSettings } from '#lib/api/types.js';
import { sourceLabel } from './payload.js';
import type { Shown } from './model.js';
import type { SettingsChange } from './push.svelte.js';

const rows: Record<string, string> = {
  requests: 'Requests waiting for you',
  opened: 'Documents and ports opened without asking',
  projects: 'New projects',
  problems: 'Projects and servers with problems',
  devices: 'New devices',
};

/** The words for a row of Nearhost's own events; one from a newer core has its own name. */
export const rowLabel = (row: string): string => (Object.hasOwn(rows, row) ? rows[row] : row);

/** Whether a device with these settings is told of row. */
export const hasRow = (settings: PushSettings | undefined, row: string): boolean =>
  !(settings?.off as string[] | undefined)?.includes(row);

/** settings with row on or off, and all else as it came. */
export function withRow(settings: PushSettings, row: string, on: boolean): PushSettings {
  if (hasRow(settings, row) === on) return settings;
  const off = on ? settings.off.filter((r) => r !== row) : [...settings.off, row];
  return { ...settings, off: off as PushSettings['off'] };
}

/** Whether two mutes are of the same: all of one source, or the same app of it, or none. */
export const sameMute = (a: PushMute, b: PushMute): boolean =>
  a.source.kind === b.source.kind &&
  a.source.name === b.source.name &&
  !!a.all === !!b.all &&
  (!!a.all || (a.app ?? '') === (b.app ?? ''));

/** settings with mute, once. */
export function muted(settings: PushSettings, mute: PushMute): PushSettings {
  if (settings.muted.some((m) => sameMute(m, mute))) return settings;
  return { ...settings, muted: [...settings.muted, mute] };
}

/** settings without mute, and the others as they came. */
export function unmuted(settings: PushSettings, mute: PushMute): PushSettings {
  return { ...settings, muted: settings.muted.filter((m) => !sameMute(m, mute)) };
}

/** Who is muted: "backup on mini", "everything from mini". */
export function muteLabel({ source, app, all }: PushMute): string {
  if (all) return `everything from ${sourceLabel({ source })}`;
  if (app) return sourceLabel({ source, app });
  return `what ${sourceLabel({ source })} sends without an app`;
}

export interface MuteChoice {
  label: string;
  change: SettingsChange;
}

/** What the menu of n offers: to mute its app there or all from there, or to undo either. */
export function muteChoices(
  settings: PushSettings | undefined,
  { source, app }: Pick<Shown, 'source' | 'app'>,
): MuteChoice[] {
  // Nearhost's own have their rows, and an unknown sender can't be told from another.
  if (!settings || source.kind === 'nearhost' || !source.name) return [];
  const { kind, name } = source;
  const one: PushMute = { source: { kind, name }, ...(app && { app }) };
  const all: PushMute = { source: { kind, name }, all: true };
  const has = (mute: PushMute) => settings.muted.some((m) => sameMute(m, mute));
  const choice = (mute: PushMute): MuteChoice =>
    has(mute)
      ? { label: `Unmute ${muteLabel(mute)}`, change: (s) => unmuted(s, mute) }
      : { label: `Mute ${muteLabel(mute)}`, change: (s) => muted(s, mute) };
  // With everything muted, muting one app as well would change nothing.
  return has(all) && !has(one) ? [choice(all)] : [choice(one), choice(all)];
}
