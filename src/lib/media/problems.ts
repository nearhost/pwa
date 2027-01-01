// Why a file of a collection can't be shown, and what its place says instead.
import type { MediaFile } from '#lib/files/model.js';

/** unshown: the browser can't show it, or its transfer broke early; nothing says which. */
export type Failure = 'gone' | 'unplayable' | 'unshown' | 'disconnected' | 'unreadable';

/** What is known of why a file failed: its transfer broke, or this browser can't decode it. */
export type Fault = 'broke' | 'undecodable';

/**
 * What went wrong with a file the browser couldn't show, from the status the core gives for it now
 * (undefined without an answer), whether the collection's server is connected, and its fault, as
 * far as that is known.
 */
export function failureOf(
  status: number | undefined,
  connected: boolean,
  fault: Fault | undefined,
): Failure {
  if (status === 404) return 'gone';
  // It is there and can be read, so it's the browser that can't, unless its transfer broke.
  if (status === 200 || status === 206) {
    if (fault === 'broke') return 'unreadable';
    return fault === 'undecodable' ? 'unplayable' : 'unshown';
  }
  if (status === 503 && !connected) return 'disconnected';
  // With its server connected, a 503 is also a file that is still being written.
  return 'unreadable';
}

/**
 * Whether to load a file that failed once more before saying so: the core can read it, so it's the
 * browser that can't, or the transfer broke. Only a MediaError's code 3 says that it can't be
 * decoded; 4, not supported, is also what a transfer that broke early gives. Otherwise a second
 * failure says so.
 */
export function loadsAgain(
  status: number | undefined,
  code: number | undefined,
  second: boolean,
): boolean {
  return (status === 200 || status === 206) && code !== 3 && !second;
}

/**
 * The fault of a file that failed, with a MediaError's code where there is one: it can't be decoded
 * (3), or it only broke off, as it was good before or the network is to blame (2). Undefined for
 * one that never got going, which may be either.
 */
export function faultOf(code: number | undefined, wasGood: boolean): Fault | undefined {
  if (code === 3) return 'undecodable';
  return wasGood || code === 2 ? 'broke' : undefined;
}

/** What is said, once, of how many files can't be shown. */
export function failedCount(n: number): string {
  if (n === 0) return '';
  return n === 1 ? '1 file can’t be shown' : `${n} files can’t be shown`;
}

/** What is said, once, when every file that failed is there after all. */
export const allShown = 'All files are shown';

const unplayable = {
  image: { title: 'This device can’t show this image', instead: 'a PNG' },
  video: { title: 'This device can’t play this video', instead: 'an MP4' },
  audio: { title: 'This device can’t play this sound', instead: 'an MP3' },
} as const;

/** The words for a failure, where server is the machine the file is on. */
export function failureText(
  f: Failure,
  kind: MediaFile['Kind'],
  server: string,
): { title: string; hint?: string; retry: boolean } {
  switch (f) {
    case 'gone':
      return {
        title: 'This file isn’t there any more',
        hint: `It was moved or deleted on ${server}.`,
        retry: false,
      };
    case 'unplayable':
    case 'unshown': {
      const { title, instead } = unplayable[kind];
      return { title, hint: `Ask the agent for ${instead} instead.`, retry: f === 'unshown' };
    }
    case 'disconnected':
      return {
        title: `${server} isn’t connected`,
        hint: 'Connect it to see this file.',
        retry: false,
      };
    case 'unreadable':
      return { title: 'Nearhost couldn’t read this file', retry: true };
  }
}
