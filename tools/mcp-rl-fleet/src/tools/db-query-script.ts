// ROK-2343 — the psql script rl_db_query sends to an env's Postgres.
//
// The hole this closes (TECH-DEBT-BACKLOG L3232): the caller's SQL used to
// be pasted into a multi-statement `psql -c` string between
// `BEGIN; SET TRANSACTION READ ONLY;` and `ROLLBACK;`, inside
// `SELECT * FROM (<sql>) AS rl_inner`. Balanced parens plus `COMMIT;` ended
// the read-only transaction, and every statement after it ran with the env
// role's full (superuser) rights.
//
// Now the caller's SQL is never spliced into SQL, psql or shell text:
//
//   1. It travels base64-encoded inside a fixed script. The base64 alphabet
//      ([A-Za-z0-9+/=]) holds no quote, backslash, `$`, `;`, `:` or
//      backtick, so it is inert to the remote shell, to psql and to the
//      SQL / dollar-quote lexer.
//   2. Postgres decodes it and opens it as a plpgsql cursor
//      (`OPEN ... FOR EXECUTE`). A cursor takes exactly ONE statement that
//      returns rows: a multi-statement string fails with "cannot open
//      multi-query plan as cursor", and COMMIT / DDL / SET fail with
//      "cannot open <X> query as cursor". Single-statement enforcement lives
//      in the server, not in a keyword filter.
//   3. The whole thing runs inside `BEGIN TRANSACTION READ ONLY` with
//      `SET LOCAL statement_timeout`. Because the caller can issue only that
//      one cursor statement, nothing can end or relax the transaction; the
//      DO block is atomic, so even a transaction-control call inside it errors.
//
// Output is unchanged: one text cell holding a JSON array of
// `row_to_json(row)` objects, at most FETCH_LIMIT of them.

export const ROW_LIMIT = 1000; // hard cap returned to caller
export const FETCH_LIMIT = ROW_LIMIT + 1; // 1001 — the truncation sentinel

/** Name of the transaction-local setting that carries the JSON result. */
const RESULT_GUC = 'rl.db_query_result';

/**
 * Strip any combination of trailing semicolons + whitespace (`;`, `; ;`).
 * A trailing `;` would be harmless to the cursor, but stripping keeps the
 * encoded payload canonical.
 */
export function normalizeSql(sql: string): string {
  return sql.trim().replace(/[;\s]+$/, '');
}

/** Base64 of the UTF-8 bytes; the only form the caller's SQL leaves in. */
export function encodeSql(sql: string): string {
  return Buffer.from(normalizeSql(sql), 'utf8').toString('base64');
}

/**
 * The fixed plpgsql body. `sqlB64` is base64 (validated by the caller), so
 * it cannot close the `'...'` literal or the `$rl$` dollar quote.
 */
function buildDoBlock(sqlB64: string): string {
  return [
    'DO $rl$',
    'DECLARE',
    '  rl_cur refcursor;',
    '  rl_row record;',
    "  rl_out text[] := '{}';",
    'BEGIN',
    '  OPEN rl_cur NO SCROLL FOR EXECUTE',
    `    convert_from(decode('${sqlB64}', 'base64'), 'UTF8');`,
    '  LOOP',
    '    FETCH rl_cur INTO rl_row;',
    '    EXIT WHEN NOT FOUND;',
    '    rl_out := array_append(rl_out, row_to_json(rl_row)::text);',
    `    EXIT WHEN cardinality(rl_out) >= ${FETCH_LIMIT};`,
    '  END LOOP;',
    '  CLOSE rl_cur;',
    `  PERFORM set_config('${RESULT_GUC}',`,
    "    '[' || array_to_string(rl_out, ',') || ']', true);",
    'END',
    '$rl$;',
  ].join('\n');
}

// Cannot fail today: Buffer's 'base64' encoder emits only [A-Za-z0-9+/]
// plus `=` padding. Kept as a tripwire so a future change to encodeSql
// (base64url, a different encoder, caller-supplied text) throws instead of
// splicing a quote or `$` into the `'...'` literal inside the `$rl$` block.
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Build the full `psql -c` script for one read-only query. Only the
 * final SELECT prints a row; `-q` hides the BEGIN / SET / DO / ROLLBACK tags.
 */
export function buildQueryScript(sql: string): string {
  const sqlB64 = encodeSql(sql);
  if (!BASE64_RE.test(sqlB64)) {
    throw new Error('rl_db_query: encoded SQL is not plain base64');
  }
  return [
    'BEGIN TRANSACTION READ ONLY;',
    "SET LOCAL statement_timeout = '5s';",
    buildDoBlock(sqlB64),
    `SELECT current_setting('${RESULT_GUC}');`,
    'ROLLBACK;',
  ].join('\n');
}
