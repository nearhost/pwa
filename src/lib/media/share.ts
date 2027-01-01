// What sharing a file takes besides the file.

/** The largest file that is fetched to be shared, in bytes: all of it is held in memory. */
export const mostToShare = 200_000_000;

export const tooLarge =
  'This file is too large to share from here. Open it in the browser instead.';
export const refused = 'This file can’t be shared from here. Open it in the browser instead.';

/** The body of an answer; undefined when it is larger than most, and no more of it is read then. */
export async function readUpTo(answer: Response, most: number): Promise<Blob | undefined> {
  const type = answer.headers.get('Content-Type') ?? '';
  const reader = answer.body?.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  // The size isn't always told beforehand.
  let size = Number(answer.headers.get('Content-Length'));
  if (size <= most) size = 0;
  while (reader && size <= most) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts, { type });
    parts.push(value);
    size += value.byteLength;
  }
  if (!reader) return new Blob([], { type });
  void reader.cancel().catch(() => {});
  return undefined;
}

// The core's, for the files it takes as media.
const types: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  weba: 'audio/webm',
};

/** A file's type by its name; empty when it isn't known. */
export function typeOf(name: string): string {
  return types[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? '';
}

/** Whether this browser shares such a file, before it is fetched. */
export function sharesFile(name: string): boolean {
  if (typeof navigator.canShare !== 'function') return false;
  return navigator.canShare({ files: [new File([], name, { type: typeOf(name) })] });
}
