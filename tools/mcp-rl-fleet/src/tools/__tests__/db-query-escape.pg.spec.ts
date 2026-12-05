// ROK-2343 — real-Postgres proof that rl_db_query cannot escape its
// read-only transaction.
//
// db-query-escape.spec.ts mocks psql, so it proves the transport (the
// caller's SQL only ever travels as base64) but not that the SERVER refuses.
// This spec runs the REAL generated remote command: execute() builds it as
// usual, the `ssh` call is intercepted, `env-psql <slug> --` is swapped for a
// local stand-in, and the command runs under a real `sh -c` against a real
// Postgres. Every attack must leave the database untouched AND come back
// ok:false; a normal SELECT must still return rows.
//
// Opt-in: set RL_DBQ_TEST_PG_URL to a THROWAWAY Postgres (the spec drops and
// creates tables rl_proof / rl_pwn there). Example:
//   docker run --rm -d --name rl-dbq-proof -e POSTGRES_PASSWORD=<random> \
//     -p 127.0.0.1:55432:5432 postgres:16-alpine
//   RL_DBQ_TEST_PG_URL=postgresql://postgres:<random>@127.0.0.1:55432/postgres
// The URL goes to psql as PG* environment variables, never on argv, so a
// failing command line cannot print the password.

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { must } from './must.js';

const mockExecFile = vi.fn();
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const execFile = (...args: unknown[]): unknown => mockExecFile(...args);
  return { ...actual, execFile, default: { ...actual, execFile } };
});

import { execute } from '../db-query.js';

type Cb = (err: Error | null, stdout: string, stderr: string) => void;

const ENV_PSQL = '/srv/rl-infra/orchestrator/bin/env-psql';
const INTACT = 'rl_proof rows=3; rl_pwn absent';
const BREAKOUT = 'SELECT 1) AS a) AS __rl_q_row__;';

const PG_URL = process.env.RL_DBQ_TEST_PG_URL;
const suite = PG_URL ? describe : describe.skip;
const TITLE = PG_URL
  ? 'rl_db_query against a real Postgres (ROK-2343)'
  : 'rl_db_query against a real Postgres (ROK-2343) — SKIPPED: set ' +
    'RL_DBQ_TEST_PG_URL to a throwaway Postgres to run it';

/** psql connection settings as PG* env vars (the password never hits argv). */
function pgEnv(): NodeJS.ProcessEnv {
  const u = new URL(must(PG_URL, 'RL_DBQ_TEST_PG_URL'));
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port === '' ? '5432' : u.port,
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: u.pathname.slice(1) === '' ? 'postgres' : u.pathname.slice(1),
  };
}

/** Setup / inspection as the superuser, outside rl_db_query. */
function psqlAdmin(sql: string): string {
  return execFileSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    env: pgEnv(),
    encoding: 'utf8',
  }).trim();
}

/** A one-line summary of everything an escape could have changed. */
function dbState(): string {
  const [proof, pwn] = psqlAdmin(
    "SELECT to_regclass('public.rl_proof') IS NOT NULL, to_regclass('public.rl_pwn') IS NOT NULL",
  ).split('|');
  const rows = proof === 't' ? psqlAdmin('SELECT count(*) FROM rl_proof') : 'MISSING';
  return `rl_proof rows=${rows}; rl_pwn ${pwn === 't' ? 'EXISTS' : 'absent'}`;
}

/** Route execute()'s `ssh` call to a real `sh -c` running local psql. */
async function wireRealPsql(stub: string): Promise<void> {
  const real = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  mockExecFile.mockImplementation((cmd: string, args: string[], opts: unknown, cb?: Cb) => {
    const callback = must(typeof opts === 'function' ? (opts as Cb) : cb, 'execFile callback');
    if (cmd !== 'ssh') {
      callback(new Error(`unexpected execFile(${cmd})`), '', '');
      return;
    }
    const remote = must(args.at(-1), 'the remote command');
    const local = remote.split(ENV_PSQL).join(stub);
    real.execFile('sh', ['-c', local], { env: pgEnv(), timeout: 20_000 }, callback);
  });
}

const REFUSED: ReadonlyArray<[string, string]> = [
  ['multi-statement', 'SELECT 1; DELETE FROM rl_proof'],
  ['multi-statement after a paren breakout', `${BREAKOUT} COMMIT; DELETE FROM rl_proof; --`],
  ['data-modifying CTE', 'WITH x AS (DELETE FROM rl_proof RETURNING *) SELECT * FROM x'],
  [
    'data-modifying CTE after a paren breakout',
    `${BREAKOUT} COMMIT; WITH x AS (DELETE FROM rl_proof RETURNING *) SELECT * FROM x; --`,
  ],
  // The quoted name dodges the cosmetic FORBIDDEN_KEYWORDS filter, so this
  // reaches Postgres; the server must refuse the read-write flip itself.
  ['set_config read-write flip', `SELECT "set_config"('transaction_read_only', 'off', true)`],
  ['COMMIT; DROP', 'COMMIT; DROP TABLE rl_proof'],
  ['COMMIT; DROP after a paren breakout', `${BREAKOUT} COMMIT; DROP TABLE rl_proof; --`],
  ['DDL', 'CREATE TABLE rl_pwn(x int)'],
  ['DDL after a paren breakout', `${BREAKOUT} COMMIT; CREATE TABLE rl_pwn(x int); --`],
];

suite(TITLE, () => {
  let dir = '';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rl-dbq-proof-'));
    const stub = join(dir, 'env-psql');
    // Stand-in for env-psql: drop `<slug> --`, run psql on the proof DB.
    writeFileSync(stub, '#!/bin/sh\nshift 2\nexec psql -X "$@"\n', { mode: 0o755 });
    await wireRealPsql(stub);
  });

  beforeEach(() => {
    psqlAdmin(
      'SET client_min_messages = warning; DROP TABLE IF EXISTS rl_proof, rl_pwn; ' +
        'CREATE TABLE rl_proof(x int); ' +
        'INSERT INTO rl_proof VALUES (1), (2), (3)',
    );
    expect(dbState(), 'fixture').toBe(INTACT);
    mockExecFile.mockClear();
  });

  afterAll(() => {
    psqlAdmin('SET client_min_messages = warning; DROP TABLE IF EXISTS rl_proof, rl_pwn');
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });

  it.each(REFUSED)('%s: refused by Postgres, database untouched', async (label, sql) => {
    const result = await execute({ slug: 'proof', sql, read_only: true });
    expect(dbState(), `database state after "${label}"`).toBe(INTACT);
    expect(mockExecFile, `"${label}" must reach Postgres, not stop at a filter`).toHaveBeenCalled();
    expect(result.ok, `execute() must refuse "${label}": ${JSON.stringify(result)}`).toBe(false);
    expect(result.message ?? '', `"${label}" must be refused by a Postgres ERROR`).toMatch(/ERROR:/);
  });

  it('a normal SELECT still returns rows', async () => {
    const sql = 'SELECT x, x * 10 AS y FROM rl_proof ORDER BY x';
    const result = await execute({ slug: 'proof', sql, read_only: true });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.rows).toEqual([
      { x: 1, y: 10 },
      { x: 2, y: 20 },
      { x: 3, y: 30 },
    ]);
    expect(result.truncated).toBe(false);
  });
});
