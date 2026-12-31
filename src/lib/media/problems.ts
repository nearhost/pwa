// Why a file of a collection can't be shown, and what its place says instead.
import type { MediaFile } from '#lib/files/model.js';

export type Failure = 'gone' | 'unplayable' | 'disconnected' | 'unreadable';

/**
 * What went wrong with a file the browser couldn't show, from the status the core gives for it now
 * (undefined without an answer) and whether the collection's server is connected.
 */
export function failureOf(status: number | undefined, connected: boolean): Failure {
  if (status === 404) return 'gone';
  // It is there and can be read, so it's the browser that can't.
  if (status === 200 || status === 206) return 'unplayable';
  if (status === 503 && !connected) return 'disconnected';
  // With its server connected, a 503 is also a file that is still being written.
  return 'unreadable';
}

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
    case 'unplayable': {
      const { title, instead } = unplayable[kind];
      return { title, hint: `Ask the agent for ${instead} instead.`, retry: false };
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
