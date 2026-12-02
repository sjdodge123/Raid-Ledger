/**
 * Keep the database password out of child-process argv (ROK-2341).
 *
 * pg_dump / pg_restore / psql used to receive the full DATABASE_URL —
 * password included — as an argument, readable by any local user from
 * `/proc/<pid>/cmdline` / `ps` while the nightly backup ran. The URL is split:
 * argv carries it without the password, the child's env carries PGPASSWORD.
 */

/** A DB URL with its password moved out. */
export interface DbUrlSecretSplit {
  /** The URL minus the password; the input unchanged when it can't be split. */
  url: string;
  /** The percent-decoded password, or undefined when the URL has none. */
  password: string | undefined;
}

/** What a pg_* spawn needs to run without its password in argv. */
export interface PgSecretInvocation {
  /** The argv-safe URL. */
  url: string;
  /** execFile options: `process.env` plus PGPASSWORD when the URL had one. */
  options: { env: NodeJS.ProcessEnv };
  /** `['-e', 'PGPASSWORD']` for `docker exec` when there is a password. */
  dockerEnvArgs: string[];
}

/** Percent-decode, keeping the raw text when the escape is malformed. */
function decodePassword(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Split a postgres URL into an argv-safe URL and its password.
 *
 * Never throws: a string `new URL()` cannot parse (multi-host
 * `h1:5432,h2:5432`, a key=value conninfo) comes back unchanged with no
 * password, so the backup still runs exactly as before. User, host, port,
 * database and query params are kept (except a `password` query param).
 */
export function splitDbUrlSecret(dbUrl: string): DbUrlSecretSplit {
  let parsed: URL;
  try {
    parsed = new URL(dbUrl);
  } catch {
    return { url: dbUrl, password: undefined };
  }
  // libpq also accepts `?password=`, and a query param overrides the
  // userinfo one, so it wins here too and leaves the argv URL as well.
  const queryPassword = parsed.searchParams.get('password');
  if (parsed.password === '' && queryPassword === null) {
    return { url: dbUrl, password: undefined };
  }
  const password = queryPassword ?? decodePassword(parsed.password);
  parsed.password = '';
  if (queryPassword !== null) parsed.searchParams.delete('password');
  return { url: parsed.toString(), password };
}

/**
 * Everything a pg_* execFile call needs: the argv-safe URL, the env carrying
 * PGPASSWORD (merged over `process.env`; an inherited PGPASSWORD is kept when
 * the URL has no password), and the bare `-e PGPASSWORD` flag for
 * `docker exec`, which makes the docker CLI read the value from its own env so
 * neither the host argv nor the container argv carries it.
 */
export function pgSecretInvocation(dbUrl: string): PgSecretInvocation {
  const { url, password } = splitDbUrlSecret(dbUrl);
  if (password === undefined) {
    return { url, options: { env: { ...process.env } }, dockerEnvArgs: [] };
  }
  return {
    url,
    options: { env: { ...process.env, PGPASSWORD: password } },
    dockerEnvArgs: ['-e', 'PGPASSWORD'],
  };
}
