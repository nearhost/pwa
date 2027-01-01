/**
 * A folder as people read it. The core stores a Windows server's paths in the form its SFTP uses,
 * `/C:/Users/ecs/proj`; the CLI and terminal interface show `C:\Users\ecs\proj`, and so does this
 * app. Any other path (POSIX, local, empty) is returned as it is. Values sent to the core use the
 * stored form: see storedPath.
 */
export function displayPath(p: string): string {
  const m = /^\/([A-Za-z]):(\/.*)?$/.exec(p);
  if (!m) return p;
  const rest = (m[2] ?? '').slice(1).replaceAll('/', '\\');
  return `${m[1].toUpperCase()}:\\${rest}`;
}

/**
 * The inverse of displayPath: what a user types for a Windows folder (`C:\x\y`, `C:/x/y`, `c:\`)
 * as the core stores it (`/C:/x/y`, `/C:/`). Any other string is returned as it is.
 */
export function storedPath(text: string): string {
  const m = /^([A-Za-z]):([\\/].*)$/.exec(text);
  if (!m) return text;
  const rest = m[2].slice(1).replaceAll('\\', '/');
  return `/${m[1].toUpperCase()}:/${rest}`;
}

/**
 * The drive or the Windows share that the folder p is the whole of, in either form, as the core's
 * terminal prompt tells it; undefined for a folder on one.
 */
export function wholeOf(p: string): { is: 'drive' | 'share'; name: string } | undefined {
  const drive = /^\/?([A-Za-z]:)[\\/]*$/.exec(p);
  if (drive) return { is: 'drive', name: drive[1].toUpperCase() };
  const share = /^[\\/]{2}([^\\/]+)[\\/]([^\\/]+)[\\/]?$/.exec(p);
  return share ? { is: 'share', name: `\\\\${share[1]}\\${share[2]}` } : undefined;
}
