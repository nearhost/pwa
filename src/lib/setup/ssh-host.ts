// A server's SSH host as the config writes it, and the form's fields it is made of: the same
// rules as the core's setup.JoinSSHHost and setup.SplitSSHHost (internal/setup/servers.go).

export interface SSHHostFields {
  /** A host named in the SSH config; when set it is the whole SSH host. */
  alias?: string;
  user: string;
  host: string;
  /** '' while the field is empty, which counts as 22. */
  port: number | '';
}

/** The SSH host the fields make: the alias, else host, user@host or ssh://user@host:port. */
export function sshHostOf(f: SSHHostFields): string {
  if (f.alias) return f.alias;
  const user = f.user ? `${f.user}@` : '';
  if (f.port === '' || f.port === 0 || f.port === 22) return user + f.host;
  const host = f.host.includes(':') ? `[${f.host}]` : f.host;
  return `ssh://${user}${host}:${f.port}`;
}

/** The fields an SSH host is made of. A bare name stays a host: only the config can say it is an alias. */
export function splitSSHHost(s: string): SSHHostFields {
  const uri = s.startsWith('ssh://');
  let rest = uri ? s.slice('ssh://'.length) : s;
  let user = '';
  const at = rest.indexOf('@');
  if (at >= 0) {
    user = rest.slice(0, at);
    rest = rest.slice(at + 1);
  }
  if (!uri) return { user, host: rest, port: '' };
  rest = rest.replace(/\/$/, '');
  if (rest.startsWith('[')) {
    const end = rest.indexOf(']');
    if (end > 0) {
      const inner = rest.slice(1, end);
      const after = rest.slice(end + 1);
      if (after === '') return { user, host: inner, port: '' };
      if (after.startsWith(':') && /^\d+$/.test(after.slice(1))) {
        return { user, host: inner, port: Number(after.slice(1)) };
      }
    }
    return { user, host: rest, port: '' };
  }
  const colon = rest.indexOf(':');
  if (colon >= 0) {
    const port = rest.slice(colon + 1);
    if (!port.includes(':') && /^\d+$/.test(port)) {
      return { user, host: rest.slice(0, colon), port: Number(port) };
    }
  }
  return { user, host: rest, port: '' };
}
