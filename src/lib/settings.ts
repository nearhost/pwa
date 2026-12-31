// This device's settings, kept in localStorage under nearhost.*. Storage can throw (blocked site
// data, some private modes); a setting then reads as its default, and a change made here is kept
// in memory, so it lasts the session.

import { dismissals } from './dismissals.svelte.js';

export type OpenProjectsIn = 'app' | 'browser';

const openKey = 'nearhost.openProjectsIn';
const alwaysPrefix = 'nearhost.alwaysBrowser.';

// What this session set, which storage may not have kept.
const remembered: Record<string, boolean> = {};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Set when storage refused the last change, so it lasts the session; cleared once storage takes one.
let rememberedOpen: OpenProjectsIn | undefined;

/** Where Preview opens a project: the app's frame (the default) or the browser. */
export function openProjectsIn(): OpenProjectsIn {
  if (rememberedOpen) return rememberedOpen;
  return read(openKey) === 'browser' ? 'browser' : 'app';
}

export function setOpenProjectsIn(where: OpenProjectsIn) {
  try {
    localStorage.setItem(openKey, where);
    rememberedOpen = undefined;
  } catch {
    rememberedOpen = where;
  }
}

/** Whether this device always opens project name in the browser. */
export function alwaysBrowser(name: string): boolean {
  return remembered[name] ?? read(alwaysPrefix + name) === '1';
}

export function setAlwaysBrowser(name: string, on: boolean) {
  remembered[name] = on;
  try {
    if (on) localStorage.setItem(alwaysPrefix + name, '1');
    else localStorage.removeItem(alwaysPrefix + name);
  } catch {
    // Not kept in storage; remembered above for this session.
  }
}

/** How the reader shows a document: on paper, in the app's colours, or as the agent wrote it. */
export type DocumentsTheme = 'paper' | 'app' | 'written';

const themeKey = 'nearhost.documentsTheme';
let rememberedTheme: DocumentsTheme | undefined;

function isDocumentsTheme(value: unknown): value is DocumentsTheme {
  return value === 'paper' || value === 'app' || value === 'written';
}

/** The reader's theme on this device: paper unless set. */
export function documentsTheme(): DocumentsTheme {
  if (rememberedTheme) return rememberedTheme;
  const stored = read(themeKey);
  return isDocumentsTheme(stored) ? stored : 'paper';
}

export function setDocumentsTheme(theme: DocumentsTheme) {
  rememberedTheme = theme;
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    // Not kept in storage; remembered above for this session.
  }
}

const dismissedPrefix = 'nearhost.dismissedOpened.';
const dismissed: Record<string, string> = {};

/** When an entry (a tree or a passthrough) was opened as of the person's last dismissal of it. */
export function dismissedAt(key: string): string | undefined {
  return dismissed[key] ?? read(dismissedPrefix + key) ?? undefined;
}

/** Hides an entry (a tree or a passthrough), up to the time opened, from the Opened list. */
export function dismissOpened(key: string, opened: string) {
  dismissed[key] = opened;
  try {
    localStorage.setItem(dismissedPrefix + key, opened);
  } catch {
    // Not kept in storage; remembered above for this session.
  }
  dismissals.version++;
}

/**
 * Forgets the dismissals whose key isn't in `keys` (the trees and passthroughs the core still has),
 * so they don't pile up. Other settings are left alone.
 */
export function pruneDismissals(keys: Set<string>) {
  for (const key of Object.keys(dismissed)) if (!keys.has(key)) delete dismissed[key];
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (name?.startsWith(dismissedPrefix) && !keys.has(name.slice(dismissedPrefix.length))) {
        stale.push(name);
      }
    }
    for (const name of stale) localStorage.removeItem(name);
  } catch {
    // Storage isn't there; nothing was kept.
  }
}

const offeredKey = 'nearhost.notificationsOffered';
let rememberedOffered = false;

/** Whether the overview has made its one offer of notifications: dismissed, or turned on. */
export function notificationsOffered(): boolean {
  return rememberedOffered || read(offeredKey) === '1';
}

/** Has the overview offer them again, as to the new device this is once it is paired again. */
export function forgetNotificationsOffered() {
  rememberedOffered = false;
  try {
    localStorage.removeItem(offeredKey);
  } catch {
    // Storage isn't there; nothing was kept.
  }
  dismissals.version++;
}

export function setNotificationsOffered() {
  try {
    localStorage.setItem(offeredKey, '1');
  } catch {
    rememberedOffered = true;
  }
  dismissals.version++;
}
