/**
 * ROK-2341: pg_dump / pg_restore / psql must never see the database password
 * in argv (readable from `/proc/<pid>/cmdline` / `ps` by any local user). The
 * URL is split: argv keeps everything but the password, which moves to the
 * child's env as PGPASSWORD.
 */
import { pgSecretInvocation, splitDbUrlSecret } from './backup-db-url.helpers';

describe('splitDbUrlSecret (ROK-2341)', () => {
  it('strips a plain password and keeps user, host, port and db', () => {
    const out = splitDbUrlSecret('postgresql://user:hunter2@db:5432/raid');
    expect(out.password).toBe('hunter2');
    expect(out.url).toBe('postgresql://user@db:5432/raid');
  });

  it('percent-decodes the password it moves to the env', () => {
    const out = splitDbUrlSecret('postgres://user:p%40ss%2Fw%25rd@db/raid');
    expect(out.password).toBe('p@ss/w%rd');
    expect(out.url).not.toContain('p%40ss');
    expect(out.url).toBe('postgres://user@db/raid');
  });

  it('keeps the query params', () => {
    const out = splitDbUrlSecret(
      'postgresql://user:pw@db:5432/raid?sslmode=require&application_name=rl',
    );
    expect(out.password).toBe('pw');
    expect(out.url).toBe(
      'postgresql://user@db:5432/raid?sslmode=require&application_name=rl',
    );
  });

  it('moves a ?password= query param out of the URL (libpq form)', () => {
    const split = splitDbUrlSecret(
      'postgresql://rl@localhost:5432/rl?sslmode=disable&password=q%26w',
    );
    expect(split.password).toBe('q&w');
    expect(split.url).not.toContain('password');
    expect(split.url).toContain('sslmode=disable');
  });

  it('prefers the query password over the userinfo one, as libpq does', () => {
    const split = splitDbUrlSecret(
      'postgresql://rl:userinfo@localhost:5432/rl?password=query',
    );
    expect(split.password).toBe('query');
    expect(split.url).not.toContain('userinfo');
    expect(split.url).not.toContain('query');
  });

  it('returns a URL without a password unchanged', () => {
    const url = 'postgresql://user@db:5432/raid?sslmode=disable';
    expect(splitDbUrlSecret(url)).toEqual({ url, password: undefined });
  });

  it('falls back to the URL unchanged when it cannot be parsed (multi-host)', () => {
    const url = 'postgresql://user:pw@h1:5432,h2:5432/raid';
    expect(splitDbUrlSecret(url)).toEqual({ url, password: undefined });
  });

  it('falls back to the URL unchanged for a non-URL conninfo string', () => {
    const url = 'host=db dbname=raid';
    expect(splitDbUrlSecret(url)).toEqual({ url, password: undefined });
  });

  it('keeps a malformed percent-escape raw instead of throwing', () => {
    const out = splitDbUrlSecret('postgresql://user:50%zz@db/raid');
    expect(out.password).toBe('50%zz');
    expect(out.url).toBe('postgresql://user@db/raid');
  });
});

describe('pgSecretInvocation (ROK-2341)', () => {
  const ORIGINAL = process.env.PGPASSWORD;
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.PGPASSWORD;
    else process.env.PGPASSWORD = ORIGINAL;
  });

  it('puts the password in env PGPASSWORD merged over process.env', () => {
    process.env.PGPASSWORD = 'inherited';
    const inv = pgSecretInvocation('postgresql://user:pw@db/raid');
    expect(inv.url).toBe('postgresql://user@db/raid');
    expect(inv.options.env.PGPASSWORD).toBe('pw');
    expect(inv.options.env.PATH).toBe(process.env.PATH);
    expect(inv.dockerEnvArgs).toEqual(['-e', 'PGPASSWORD']);
  });

  it('keeps an inherited PGPASSWORD and adds no docker flag without a URL password', () => {
    process.env.PGPASSWORD = 'inherited';
    const inv = pgSecretInvocation('postgresql://user@db/raid');
    expect(inv.options.env.PGPASSWORD).toBe('inherited');
    expect(inv.dockerEnvArgs).toEqual([]);
  });
});
