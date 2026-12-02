#!/usr/bin/env bash
# ROK-2341 (L3170): unit tests for docker/allinone/pg-auth.sh — the embedded
# Postgres auth hardening (random role password in /data/.pg_password, peer +
# scram-sha-256 pg_hba.conf, DATABASE_URL rebuilt for the api). Pure shell:
# su-exec/psql are replaced by a recording stub, paths point at a temp dir.
# check() evals its single-quoted expressions; RL_PG_* are read by the sourced helper.
# shellcheck disable=SC2016,SC2034
set -uo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

# Portable stand-in for entrypoint.sh's not_plain_file (GNU/busybox stat -c,
# BSD stat -f): same contract — true for a symlink, non-file or link count > 1.
not_plain_file() {
  [ -L "$1" ] && return 0
  [ -e "$1" ] || return 1
  [ -f "$1" ] || return 0
  local links
  links=$(stat -c %h "$1" 2>/dev/null || stat -f %l "$1")
  [ "$links" != 1 ]
}

export RL_PG_PASSWORD_FILE="$WORK/data/.pg_password"
RL_PG_PASSWORD_OWNER="$(id -u):$(id -g)"
RL_PG_HBA_OWNER="$RL_PG_PASSWORD_OWNER"
export RL_PG_PASSWORD_OWNER RL_PG_HBA_OWNER
export PGDATA="$WORK/pgdata"
export RL_SU_EXEC="$WORK/su-exec-stub"
mkdir -p "$WORK/data" "$PGDATA"
# shellcheck source-path=SCRIPTDIR source=../../docker/allinone/pg-auth.sh
. "$REPO_ROOT/docker/allinone/pg-auth.sh"

file_mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

# --- password file -----------------------------------------------------------
rl_pg_ensure_password_file >/dev/null; rc=$?
PW1="$(cat "$RL_PG_PASSWORD_FILE" 2>/dev/null)"
check "fresh: ensure succeeds" '[ "$rc" = 0 ]'
check "fresh: GENERATED=1" '[ "${RL_PG_PASSWORD_GENERATED:-}" = 1 ]'
check "fresh: hex, >=32 chars" '[[ "$PW1" =~ ^[0-9a-f]{32,}$ ]]'
check "fresh: mode 600" '[ "$(file_mode "$RL_PG_PASSWORD_FILE")" = 600 ]'
check "fresh: no trailing newline" '[ "$(wc -c < "$RL_PG_PASSWORD_FILE" | tr -d " ")" = "${#PW1}" ]'

rl_pg_ensure_password_file >/dev/null; rc=$?
check "second boot: ensure succeeds" '[ "$rc" = 0 ]'
check "second boot: GENERATED=0" '[ "$RL_PG_PASSWORD_GENERATED" = 0 ]'
check "second boot: password unchanged" '[ "$(cat "$RL_PG_PASSWORD_FILE")" = "$PW1" ]'

: > "$RL_PG_PASSWORD_FILE"
rl_pg_ensure_password_file >/dev/null
check "empty file: regenerated" '[ "$RL_PG_PASSWORD_GENERATED" = 1 ] && [ "$(cat "$RL_PG_PASSWORD_FILE")" != "$PW1" ]'
PW1="$(cat "$RL_PG_PASSWORD_FILE")"

printf "x'; DROP ROLE postgres; --" > "$RL_PG_PASSWORD_FILE"
rl_pg_ensure_password_file >/dev/null 2>&1; rc=$?
check "malformed content: refused" '[ "$rc" != 0 ]'
check "malformed content: left in place" '[ "$(cat "$RL_PG_PASSWORD_FILE")" = "x'"'"'; DROP ROLE postgres; --" ]'
printf '%s' "$PW1" > "$RL_PG_PASSWORD_FILE"

mv "$RL_PG_PASSWORD_FILE" "$WORK/real"
printf 'secret' > "$WORK/target"
ln -s "$WORK/target" "$RL_PG_PASSWORD_FILE"
rl_pg_ensure_password_file >/dev/null 2>&1; rc=$?
check "symlink: refused" '[ "$rc" != 0 ]'
check "symlink: target untouched" '[ "$(cat "$WORK/target")" = secret ]'
rm -f "$RL_PG_PASSWORD_FILE"
ln "$WORK/real" "$RL_PG_PASSWORD_FILE"
rl_pg_ensure_password_file >/dev/null 2>&1; rc=$?
check "hard link: refused" '[ "$rc" != 0 ]'
rm -f "$RL_PG_PASSWORD_FILE"; mv "$WORK/real" "$RL_PG_PASSWORD_FILE"

# --- pg_hba.conf ---------------------------------------------------------------
HBA="$PGDATA/pg_hba.conf"
printf '# comment with trust\nlocal all all trust\nhost all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n' > "$HBA"
ORIG="$(cat "$HBA")"
check "trust hba: needs hardening" 'rl_pg_hba_needs_hardening'
rl_pg_write_hardened_hba >/dev/null; rc=$?
check "rewrite succeeds" '[ "$rc" = 0 ]'
check "rewrite: no trust line left" '! grep -Eq "^[^#]*[[:space:]]trust" "$HBA"'
check "rewrite: local peer" 'grep -Eq "^local[[:space:]]+all[[:space:]]+all[[:space:]]+peer$" "$HBA"'
check "rewrite: 127.0.0.1 scram" 'grep -Eq "^host[[:space:]]+all[[:space:]]+all[[:space:]]+127\.0\.0\.1/32[[:space:]]+scram-sha-256$" "$HBA"'
check "rewrite: ::1 scram" 'grep -Eq "^host[[:space:]]+all[[:space:]]+all[[:space:]]+::1/128[[:space:]]+scram-sha-256$" "$HBA"'
check "rewrite: mode 600" '[ "$(file_mode "$HBA")" = 600 ]'
check "rewrite: backup holds the original" '[ "$(cat "$HBA.pre-rok2341")" = "$ORIG" ]'
check "hardened hba: no longer needs hardening" '! rl_pg_hba_needs_hardening'
printf 'host all all 0.0.0.0/0 trust\n' > "$HBA"
rl_pg_write_hardened_hba >/dev/null
check "backup written once only" '[ "$(cat "$HBA.pre-rok2341")" = "$ORIG" ]'
check "no temp file left" '[ ! -e "$HBA.rl-new" ]'

# --- role password apply (argv must never carry the password) -----------------
cat > "$RL_SU_EXEC" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" > "$WORK/argv"
printf '%s' "\${RL_PG_NEW_PASSWORD:-}" > "$WORK/env"
cat > "$WORK/stdin"
STUB
chmod +x "$RL_SU_EXEC"
rl_pg_apply_role_password >/dev/null; rc=$?
check "apply succeeds" '[ "$rc" = 0 ]'
check "apply: runs psql as postgres" 'grep -q "^postgres psql" "$WORK/argv"'
check "apply: password not in argv" '! grep -q "$PW1" "$WORK/argv"'
check "apply: password not in SQL text" '! grep -q "$PW1" "$WORK/stdin"'
check "apply: password passed via env" '[ "$(cat "$WORK/env")" = "$PW1" ]'
check "apply: SQL reads it with \\getenv" 'grep -q "^\\\\getenv rl_pw RL_PG_NEW_PASSWORD$" "$WORK/stdin"'
check "apply: scram encryption" 'grep -q "password_encryption = '"'"'scram-sha-256'"'"'" "$WORK/stdin"'
check "apply: quoted variable" 'grep -q "ALTER ROLE raid_ledger WITH LOGIN PASSWORD :'"'"'rl_pw'"'"';" "$WORK/stdin"'
check "apply: statement kept out of the server log" 'grep -q "log_min_error_statement = panic" "$WORK/stdin"'
check "apply: env var not left exported" '[ -z "${RL_PG_NEW_PASSWORD:-}" ]'
rl_pg_apply_role_password CREATE >/dev/null; rc=$?
check "apply CREATE: role created with the password in one statement" '[ "$rc" = 0 ] && grep -q "^CREATE ROLE raid_ledger WITH LOGIN PASSWORD :'"'"'rl_pw'"'"';$" "$WORK/stdin" && ! grep -q "^ALTER" "$WORK/stdin"'
check "apply CREATE: password not in SQL text" '! grep -q "$PW1" "$WORK/stdin"'
rm -f "$WORK/stdin"
rl_pg_apply_role_password "DROP" >/dev/null 2>&1; rc=$?
check "apply: unknown verb refused before psql runs" '[ "$rc" != 0 ] && [ ! -e "$WORK/stdin" ]'

# --- entrypoint wiring: re-apply on every non-fresh boot (interrupted upgrade) --
EP="$REPO_ROOT/docker/allinone/entrypoint.sh"
check "entrypoint: apply gated on non-fresh init only" 'grep -q "^  if \[ \"\$RL_PG_FRESH_INIT\" = 0 \]; then$" "$EP"'
check "entrypoint: apply not gated on a new file or a trust line" '! grep -q "RL_PG_PASSWORD_GENERATED\" = 1" "$EP"'
check "init-db: role created with its password" 'grep -q "^  rl_pg_apply_role_password CREATE$" "$REPO_ROOT/docker/allinone/init-db.sh" && ! grep -q "CREATE USER raid_ledger" "$REPO_ROOT/docker/allinone/init-db.sh"'

# --- DATABASE_URL for the api ---------------------------------------------------
export DATABASE_URL="$RL_PG_DEFAULT_URL"
rl_pg_resolve_database_url >/dev/null; rc=$?
check "default url: rebuilt" '[ "$rc" = 0 ] && [ "$DATABASE_URL" = "postgresql://raid_ledger:${PW1}@localhost:5432/raid_ledger" ]'
check "default url: exported" '[ "$(bash -c "printf %s \"\$DATABASE_URL\"")" = "$DATABASE_URL" ]'
export DATABASE_URL="postgresql://me:custom@db.example:5432/rl"
rl_pg_resolve_database_url >/dev/null
check "override url: untouched" '[ "$DATABASE_URL" = "postgresql://me:custom@db.example:5432/rl" ]'
# Operator copies of the old default (embedded DB, old constant password) are
# upgraded too; host, port and query string are kept.
url_case() { # <label> <input> <expected>
  export DATABASE_URL="$2"; rl_pg_resolve_database_url >/dev/null
  check "$1" '[ "$DATABASE_URL" = "'"$3"'" ]'
}
url_case "old-pw url: 127.0.0.1, no port" "postgresql://raid_ledger:raid_ledger@127.0.0.1/raid_ledger" "postgresql://raid_ledger:${PW1}@127.0.0.1/raid_ledger"
url_case "old-pw url: [::1] + query kept" "postgresql://raid_ledger:raid_ledger@[::1]:5432/raid_ledger?sslmode=disable&application_name=rl" "postgresql://raid_ledger:${PW1}@[::1]:5432/raid_ledger?sslmode=disable&application_name=rl"
url_case "old-pw url: postgres:// scheme" "postgres://raid_ledger:raid_ledger@localhost:5432/raid_ledger?connect_timeout=5" "postgres://raid_ledger:${PW1}@localhost:5432/raid_ledger?connect_timeout=5"
url_case "override: other port untouched" "postgresql://raid_ledger:raid_ledger@localhost:5433/raid_ledger" "postgresql://raid_ledger:raid_ledger@localhost:5433/raid_ledger"
url_case "override: other host untouched" "postgresql://raid_ledger:raid_ledger@db:5432/raid_ledger" "postgresql://raid_ledger:raid_ledger@db:5432/raid_ledger"
url_case "override: other password untouched" "postgresql://raid_ledger:other@localhost:5432/raid_ledger" "postgresql://raid_ledger:other@localhost:5432/raid_ledger"
url_case "override: other database untouched" "postgresql://raid_ledger:raid_ledger@localhost:5432/raid_ledger_test" "postgresql://raid_ledger:raid_ledger@localhost:5432/raid_ledger_test"
url_case "override: other user untouched" "postgresql://postgres:raid_ledger@localhost:5432/raid_ledger" "postgresql://postgres:raid_ledger@localhost:5432/raid_ledger"
export DATABASE_URL="$RL_PG_DEFAULT_URL"
printf 'bad pw' > "$RL_PG_PASSWORD_FILE"
rl_pg_resolve_database_url >/dev/null 2>&1; rc=$?
check "default url + malformed file: refused" '[ "$rc" != 0 ] && [ "$DATABASE_URL" = "$RL_PG_DEFAULT_URL" ]'

# The helper's default must match the image's baked ENV, or the default URL
# would read as an operator override and never get the stored password.
check "RL_PG_DEFAULT_URL equals Dockerfile.allinone ENV DATABASE_URL" \
  'grep -qxF "ENV DATABASE_URL=$RL_PG_DEFAULT_URL" "$REPO_ROOT/Dockerfile.allinone"'

if [ "$FAILS" -gt 0 ]; then echo "allinone-pg-auth: $FAILS failure(s)"; exit 1; fi
echo "allinone-pg-auth: all passed"
