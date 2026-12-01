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

/** When the newest document of a tree was opened as of the person's last dismissal of it, if any. */
export function dismissedAt(treeId: string): string | undefined {
  return dismissed[treeId] ?? read(dismissedPrefix + treeId) ?? undefined;
}

/** Hides what the core opened in a tree, up to the time opened, from the overview's Opened list. */
export function dismissOpened(treeId: string, opened: string) {
  dismissed[treeId] = opened;
  try {
    localStorage.setItem(dismissedPrefix + treeId, opened);
  } catch {
    // Not kept in storage; remembered above for this session.
  }
  dismissals.version++;
}
