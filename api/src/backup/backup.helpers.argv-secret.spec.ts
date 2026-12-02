/**
 * ROK-2341: none of the pg_dump / pg_restore / psql spawns may carry the DB
 * password in argv — host argv or `docker exec` argv. The password travels in
 * the child's env (PGPASSWORD); the docker paths forward it with a bare
 * `-e PGPASSWORD`, so the docker CLI reads the value from its own env.
 */
import {
  dropSchemas,
  runPgDumpDirect,
  runPgDumpDocker,
  runPgRestoreDirect,
  runPgRestoreDocker,
} from './backup.helpers';

const mockCalls: unknown[][] = [];

type MockExecCallback = (
  err: Error | null,
  out: { stdout: string; stderr: string },
) => void;

/** Narrow execFile's trailing arg to the node-style callback. */
function mockIsExecCallback(value: unknown): value is MockExecCallback {
  return typeof value === 'function';
}

jest.mock('node:child_process', () => ({
  execFile: (...args: unknown[]): void => {
    mockCalls.push(args);
    const cb = args[args.length - 1];
    if (mockIsExecCallback(cb)) cb(null, { stdout: '', stderr: '' });
  },
}));

const SECRET = 'p@ss/word';
const DB_URL = 'postgresql://user:p%40ss%2Fword@localhost:5432/raid_ledger';

/** The string argv of a recorded execFile call. */
function argvOf(call: unknown[]): string[] {
  const argv = call[1];
  if (!Array.isArray(argv)) return [];
  return argv.filter((a): a is string => typeof a === 'string');
}

/** The PGPASSWORD a recorded execFile call hands its child, if any. */
function pgPasswordOf(call: unknown[]): unknown {
  const opts = call[2];
  if (typeof opts !== 'object' || opts === null || !('env' in opts)) return;
  const env = opts.env;
  if (typeof env !== 'object' || env === null) return;
  return 'PGPASSWORD' in env ? env.PGPASSWORD : undefined;
}

/** The recorded call whose argv contains `tool` (or whose command is it). */
function callRunning(tool: string): unknown[] {
  const call = mockCalls.find(
    (c) => c[0] === tool || (c[0] === 'docker' && argvOf(c).includes(tool)),
  );
  if (!call) throw new Error(`no execFile call ran ${tool}`);
  return call;
}

/** Assert no recorded argv (command included) carries the secret. */
function expectNoSecretInArgv(): void {
  const flat = mockCalls.flatMap((c) => [String(c[0]), ...argvOf(c)]);
  for (const arg of flat) {
    expect(arg).not.toContain(SECRET);
    expect(arg).not.toContain('p%40ss%2Fword');
  }
}

describe('backup spawns keep the DB password out of argv (ROK-2341)', () => {
  beforeEach(() => {
    mockCalls.length = 0;
  });

  it('runPgDumpDirect', async () => {
    await runPgDumpDirect('/out.dump', DB_URL);
    expectNoSecretInArgv();
    const call = callRunning('pg_dump');
    expect(argvOf(call)).toContain(
      'postgresql://user@localhost:5432/raid_ledger',
    );
    expect(pgPasswordOf(call)).toBe(SECRET);
  });

  it('runPgDumpDocker forwards PGPASSWORD by name only', async () => {
    await runPgDumpDocker('/out.dump', DB_URL, 'raid-ledger-db');
    expectNoSecretInArgv();
    const call = callRunning('pg_dump');
    expect(argvOf(call).slice(0, 4)).toEqual([
      'exec',
      '-e',
      'PGPASSWORD',
      'raid-ledger-db',
    ]);
    expect(pgPasswordOf(call)).toBe(SECRET);
  });

  it('runPgRestoreDirect', async () => {
    await runPgRestoreDirect('/in.dump', DB_URL);
    expectNoSecretInArgv();
    const call = callRunning('pg_restore');
    expect(argvOf(call)).toContain(
      '--dbname=postgresql://user@localhost:5432/raid_ledger',
    );
    expect(pgPasswordOf(call)).toBe(SECRET);
  });

  it('runPgRestoreDocker forwards PGPASSWORD by name only', async () => {
    await runPgRestoreDocker('/in.dump', DB_URL, 'raid-ledger-db');
    expectNoSecretInArgv();
    const call = callRunning('pg_restore');
    expect(argvOf(call).slice(0, 4)).toEqual([
      'exec',
      '-e',
      'PGPASSWORD',
      'raid-ledger-db',
    ]);
    expect(pgPasswordOf(call)).toBe(SECRET);
  });

  it('dropSchemas (direct and docker)', async () => {
    await dropSchemas(DB_URL, '');
    await dropSchemas(DB_URL, 'raid-ledger-db');
    expectNoSecretInArgv();
    expect(mockCalls).toHaveLength(2);
    for (const call of mockCalls) expect(pgPasswordOf(call)).toBe(SECRET);
  });
});
