// What this device's settings leave out, and the words for it: the rows of Nearhost's own events
// it turns off, and the senders it mutes. A sender is told from another by its kind as well as its
// name, so a token and a machine called the same are two. It touches no DOM.
import type { NotificationSource, PushMute, PushSettings } from '#lib/api/types.js';
import { isMuted, type Shown } from './model.js';
import { senderName, sourceParts, textOf, type LabelPart } from './payload.js';
import type { SettingsChange } from './push.svelte.js';

const rows: Record<string, string> = {
  requests: 'Requests waiting for you',
  opened: 'Documents, media and ports opened without asking',
  projects: 'New projects',
  problems: 'Projects, servers and linked machines with problems',
  devices: 'New devices and linked machines',
};

/** The words for a row of Nearhost's own events; one from a newer core has its own name. */
export const rowLabel = (row: string): string => (Object.hasOwn(rows, row) ? rows[row] : row);

/** Whether a device with these settings is told of row. */
export const hasRow = (settings: PushSettings | undefined, row: string): boolean =>
  !(settings?.off as string[] | undefined)?.includes(row);

/** What a row or a sender that these settings leave out is marked with. */
export function leftOut(
  settings: PushSettings | undefined,
  n: Pick<Shown, 'source' | 'app' | 'event'>,
): '' | 'Off' | 'Muted' {
  if (n.event && !hasRow(settings, n.event)) return 'Off';
  return isMuted(settings, n) ? 'Muted' : '';
}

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
export const muteLabel = (mute: PushMute): string => textOf(muteParts(mute));

/** muteLabel, with each name apart. */
export function muteParts({ source, app, all }: PushMute): LabelPart[] {
  if (all) return [{ text: 'everything from ' }, ...sourceParts({ source })];
  if (app) return sourceParts({ source, app });
  return [{ text: 'what ' }, ...sourceParts({ source }), { text: ' sends without an app' }];
}

/** What a sender is, to tell two of the same name apart; '' where its name says that already. */
export function senderKind(source: NotificationSource): string {
  if (source.kind === 'nearhost' || senderName(source) !== source.name) return '';
  return source.kind === 'token' ? 'a token' : 'a machine';
}

export interface MuteChoice {
  parts: LabelPart[];
  change: SettingsChange;
  /** For one that mutes: what to say of it once it is done, and how to undo it. */
  done?: { parts: LabelPart[]; undo: SettingsChange };
}

/** What the menu of one of Nearhost's own events offers: to turn its row off, or on again. */
export function rowChoice(row: string, on: boolean): MuteChoice {
  const label = rowLabel(row);
  const change: SettingsChange = (s) => withRow(s, row, !on);
  if (!on) return { parts: [{ text: label }], change };
  // Within a sentence; a row without words here is a name, which stays as it is.
  const what = Object.hasOwn(rows, row) ? label[0].toLowerCase() + label.slice(1) : row;
  const parts = [{ text: `This device no longer hears about ${what}.` }];
  return { parts: [{ text: label }], change, done: { parts, undo: (s) => withRow(s, row, true) } };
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
  const choice = (mute: PushMute): MuteChoice => {
    const who = muteParts(mute);
    const undo: SettingsChange = (s) => unmuted(s, mute);
    if (has(mute)) return { parts: [{ text: 'Unmute ' }, ...who], change: undo };
    return {
      parts: [{ text: 'Mute ' }, ...who],
      change: (s) => muted(s, mute),
      done: { parts: [{ text: 'Muted on this device: ' }, ...who, { text: '.' }], undo },
    };
  };
  // With everything muted, muting one app as well would change nothing.
  return has(all) && !has(one) ? [choice(all)] : [choice(one), choice(all)];
}
