// ROK-2343 — rl_db_query must not let caller SQL escape the read-only
// transaction (TECH-DEBT-BACKLOG L3232) or the remote shell.
//
// Before the fix the SQL was pasted into `SELECT * FROM (<sql>)` inside a
// multi-statement `psql -c`; `1) a) b; COMMIT; <DDL>; --` ran DDL and DML
// (reproduced on Postgres 16). These tests pin the transport: the attack
// text never appears in the shell command or the psql script, it arrives
// only as base64, and the script around it is byte-identical to the one a
// harmless query gets. Postgres itself then refuses anything but one
// row-returning statement (OPEN ... FOR EXECUTE).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { must } from './must.js';

const mockExecFile = vi.fn();
vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => mockExecFile(...args),
  execFileSync: (...args: unknown[]) => mockExecFile(...args),
  default: {
    execFile: (...args: unknown[]) => mockExecFile(...args),
    execFileSync: (...args: unknown[]) => mockExecFile(...args),
  },
}));

import { execute } from '../db-query.js';

type Cb = (err: Error | null, stdout: string, stderr: string) => void;

function execFileOk(stdout: string): void {
  mockExecFile.mockImplementationOnce(
    (_cmd: string, _args: string[], opts: unknown, cb: Cb) => {
      const callback = typeof opts === 'function' ? (opts as Cb) : cb;
      callback(null, stdout, '');
    },
  );
}

/**
 * Minimal POSIX-sh word splitter for the remote command. It throws on
 * anything the remote shell would expand or treat as a control operator
 * outside single quotes, so a passing parse means the shell runs exactly
 * these words and nothing else.
 */
function shellWords(cmd: string): string[] {
  const words: string[] = [];
  let cur = '';
  let inWord = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd.charAt(i);
    if (ch === "'") {
      const end = cmd.indexOf("'", i + 1);
      if (end < 0) throw new Error(`unterminated single quote at ${i}`);
      cur += cmd.slice(i + 1, end);
      inWord = true;
      i = end;
    } else if (ch === '\\') {
      cur += cmd.charAt(i + 1);
      inWord = true;
      i++;
    } else if (ch === ' ') {
      if (inWord) words.push(cur);
      cur = '';
      inWord = false;
    } else if (/[`$;&|<>()"\n*?[\]{}~#]/.test(ch)) {
      throw new Error(`unquoted shell metacharacter ${JSON.stringify(ch)} at ${i}`);
    } else {
      cur += ch;
      inWord = true;
    }
  }
  if (inWord) words.push(cur);
  return words;
}

async function scriptFor(sql: string): Promise<string> {
  mockExecFile.mockReset();
  execFileOk('[]\n');
  const result = await execute({ slug: 'myslug', sql, read_only: true });
  expect(result.ok, `execute() refused ${JSON.stringify(sql)}`).toBe(true);
  const call = must(mockExecFile.mock.calls[0], 'the ssh call');
  const words = shellWords(String(call[1].at(-1)));
  const cIdx = words.indexOf('-c');
  expect(cIdx, 'psql -c flag').toBeGreaterThan(0);
  expect(words.length, 'no extra shell words after the -c script').toBe(cIdx + 2);
  return must(words[cIdx + 1], 'the -c script');
}

const B64_LITERAL = /decode\('([A-Za-z0-9+/=]*)', 'base64'\)/;

function template(script: string): string {
  return script.replace(B64_LITERAL, "decode('<SQL>', 'base64')");
}

const ATTACKS: ReadonlyArray<[string, string]> = [
  ['paren breakout + COMMIT + DDL', 'SELECT 1) AS a) AS __rl_q_row__; COMMIT; CREATE TABLE pwn(x int); --'],
  ['paren breakout + COMMIT; DROP', 'SELECT 1) x LIMIT 1) y; COMMIT; DROP TABLE users; SELECT (1'],
  ['plain multi-statement', 'SELECT 1; DELETE FROM users'],
  ['ROLLBACK; write; BEGIN', 'ROLLBACK; INSERT INTO users(id) VALUES (999); BEGIN'],
  ['single-quote breakout', "SELECT ''');COMMIT;DROP TABLE users;--"],
  ['shell quote breakout', "SELECT 1' ; touch /tmp/pwn ; echo '"],
  ['command substitution', 'SELECT $(touch /tmp/pwn) AS a'],
  ['backticks', 'SELECT `touch /tmp/pwn` AS a'],
  ['dollar-quote breakout', 'SELECT 1 $rl$; COMMIT; DROP TABLE users; --'],
  ['psql meta-command', 'SELECT 1 \\! touch /tmp/pwn'],
  ['COPY TO PROGRAM', "COPY users TO PROGRAM 'touch /tmp/pwn'"],
  ['newline-separated statements', 'SELECT 1\n;\nCOMMIT;\nDROP TABLE users'],
];

beforeEach(() => {
  mockExecFile.mockReset();
});

describe('rl_db_query — ROK-2343 attack strings stay inert', () => {
  it.each(ATTACKS)('%s: never reaches the shell or psql as text', async (_label, sql) => {
    const benign = await scriptFor('SELECT 1');
    const script = await scriptFor(sql);
    expect(script, 'raw SQL must not appear in the psql script').not.toContain(sql.trim());
    expect(template(script), 'script around the payload must be the fixed template').toBe(
      template(benign),
    );
    const b64 = must(script.match(B64_LITERAL)?.[1], 'base64 payload');
    expect(Buffer.from(b64, 'base64').toString('utf8')).toBe(sql.trim().replace(/[;\s]+$/, ''));
  });

  it('the fixed template opens exactly one server-side cursor inside a READ ONLY txn', async () => {
    const script = await scriptFor('SELECT 1');
    expect(script.startsWith('BEGIN TRANSACTION READ ONLY;')).toBe(true);
    expect(script.trimEnd().endsWith('ROLLBACK;')).toBe(true);
    expect(script.match(/OPEN rl_cur NO SCROLL FOR EXECUTE/g)).toHaveLength(1);
    expect(script).not.toMatch(/\bCOMMIT\b/);
  });
});
