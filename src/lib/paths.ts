/**
 * A folder as people read it. The core stores a Windows server's paths in the form its SFTP uses,
 * `/C:/Users/ecs/proj`; the CLI and terminal interface show `C:\Users\ecs\proj`, and so does this
 * app. Any other path (POSIX, local, empty) is returned as it is. Values sent to the core stay in
 * the form they have: it accepts `C:\…` as typed.
 */
export function displayPath(p: string): string {
  const m = /^\/([A-Za-z]):(\/.*)?$/.exec(p);
  if (!m) return p;
  const rest = (m[2] ?? '').slice(1).replaceAll('/', '\\');
  return `${m[1].toUpperCase()}:\\${rest}`;
}
