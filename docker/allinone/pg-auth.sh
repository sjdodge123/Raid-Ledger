#!/bin/bash
# ROK-2341 (L3170): embedded Postgres authentication for the all-in-one image.
# Sourced (never executed) by entrypoint.sh and init-db.sh (root) and by
# start-api.sh (app). Before this, initdb ran with trust for local and host
# connections and the role password was the constant `raid_ledger`, so any
# process in the container could connect as any role, superuser included.
#
# - /data/.pg_password holds a random hex password for `raid_ledger` (app:app
#   0600: the api reads it; root creates it before any app process runs).
# - pg_hba.conf is `local all all peer` + scram-sha-256 on loopback TCP.
# - The password never reaches an argv (every uid can read /proc/*/cmdline):
#   it is written with the printf builtin, handed to psql through the
#   environment and read there with \getenv, and the api gets it through an
#   exported DATABASE_URL.
#
# Paths and owners are overridable for scripts/test/allinone-pg-auth.test.sh.

RL_PG_PASSWORD_FILE="${RL_PG_PASSWORD_FILE:-/data/.pg_password}"
RL_PG_PASSWORD_OWNER="${RL_PG_PASSWORD_OWNER:-app:app}"
RL_PG_HBA_OWNER="${RL_PG_HBA_OWNER:-postgres:postgres}"
RL_SU_EXEC="${RL_SU_EXEC:-/sbin/su-exec}"
# Must stay identical to Dockerfile.allinone's ENV DATABASE_URL (the baked
# default); rl_pg_url_is_embedded_default matches it and operator copies of it.
# shellcheck disable=SC2034 # documents the baked default; the test greps the Dockerfile for it
RL_PG_DEFAULT_URL='postgresql://raid_ledger:raid_ledger@localhost:5432/raid_ledger'

# rl_pg_password_valid <value>: lowercase hex, 32..128 chars. The file is
# app-writable, so nothing else is ever accepted as a password.
rl_pg_password_valid() {
  case "$1" in '' | *[!0-9a-f]*) return 1 ;; esac
  [ "${#1}" -ge 32 ] && [ "${#1}" -le 128 ]
}

# rl_pg_file_not_plain <path>: entrypoint.sh's not_plain_file (symlink, hard
# link, non-file) when it is defined, else a symlink / non-file check.
rl_pg_file_not_plain() {
  if declare -F not_plain_file > /dev/null; then not_plain_file "$1"; return; fi
  [ -L "$1" ] || { [ -e "$1" ] && [ ! -f "$1" ]; }
}

# rl_pg_read_password: prints the persisted password, or fails (with a FATAL
# line on stderr) when the file is missing, not plain or malformed.
rl_pg_read_password() {
  local pw=""
  if rl_pg_file_not_plain "$RL_PG_PASSWORD_FILE"; then
    echo "❌ FATAL: $RL_PG_PASSWORD_FILE is not a plain file (a symlink or hard link?)." >&2
    return 1
  fi
  [ -r "$RL_PG_PASSWORD_FILE" ] && pw=$(cat "$RL_PG_PASSWORD_FILE")
  if ! rl_pg_password_valid "$pw"; then
    echo "❌ FATAL: $RL_PG_PASSWORD_FILE is missing, unreadable or not a generated password." >&2
    echo "   Delete it and start the container again to generate a new one." >&2
    return 1
  fi
  printf '%s' "$pw"
}

# rl_pg_ensure_password_file (root, before any app process): creates the
# password file when absent or empty and sets RL_PG_PASSWORD_GENERATED=1;
# otherwise validates it and sets RL_PG_PASSWORD_GENERATED=0. Refuses a
# symlink or hard link exactly like /data/.jwt_secret.
rl_pg_ensure_password_file() {
  local f="$RL_PG_PASSWORD_FILE" pw
  RL_PG_PASSWORD_GENERATED=0
  if rl_pg_file_not_plain "$f"; then
    echo "❌ FATAL: $f is not a plain file (a symlink or hard link?)."
    echo "   Boot steps run as root and would follow it. Remove it (a new database"
    echo "   password is generated and applied on the next start) and start again."
    return 1
  fi
  if [ ! -s "$f" ]; then
    pw=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
    rl_pg_password_valid "$pw" || { echo "❌ FATAL: could not generate a database password"; return 1; }
    [ -e "$f" ] || ( set -C; : > "$f" ) || return 1
    chmod 600 "$f" || return 1
    printf '%s' "$pw" > "$f" || return 1
    # shellcheck disable=SC2034 # read by entrypoint.sh
    RL_PG_PASSWORD_GENERATED=1
    echo "🔑 Postgres: generated a new raid_ledger password → $f"
  else
    rl_pg_read_password > /dev/null || return 1
  fi
  chown -h "$RL_PG_PASSWORD_OWNER" "$f" && chmod 600 "$f"
}

# rl_pg_hba_needs_hardening: true while any active pg_hba.conf line uses trust.
rl_pg_hba_needs_hardening() {
  grep -Eq '^[^#]*[[:space:]]trust([[:space:]]|$)' "${PGDATA}/pg_hba.conf"
}

# rl_pg_write_hardened_hba (root, Postgres stopped): keeps the original once
# as pg_hba.conf.pre-rok2341 (the rollback copy), then swaps in peer + scram.
rl_pg_write_hardened_hba() {
  local hba="${PGDATA}/pg_hba.conf"
  local tmp="${hba}.rl-new"
  if [ ! -e "${hba}.pre-rok2341" ]; then
    cp -p "$hba" "${hba}.pre-rok2341" || return 1
  fi
  rm -f "$tmp"
  ( set -C; cat > "$tmp" ) <<'HBA' || return 1
# ROK-2341: written by the Raid Ledger all-in-one entrypoint. The original
# (trust) file is kept as pg_hba.conf.pre-rok2341.
# TYPE  DATABASE  USER  ADDRESS       METHOD
local   all       all                 peer
host    all       all   127.0.0.1/32  scram-sha-256
host    all       all   ::1/128       scram-sha-256
HBA
  chown "$RL_PG_HBA_OWNER" "$tmp" && chmod 600 "$tmp" && mv -f "$tmp" "$hba" || return 1
  echo "🔒 Postgres: pg_hba.conf → peer (socket) + scram-sha-256 (loopback TCP)"
}

# rl_pg_apply_role_password [ALTER|CREATE] (root, Postgres running): sets the
# persisted password on raid_ledger as a SCRAM verifier (CREATE makes the role
# with it in the same statement, so a fresh init never leaves a role without
# one). Idempotent: entrypoint.sh re-applies it on every non-fresh boot. The
# value reaches psql through its environment only; \getenv + :'rl_pw' quote it
# as a literal. The statement is kept out of the server log
# (log_min_error_statement) and out of pg_stat_statements when it is loaded.
rl_pg_apply_role_password() {
  local pw verb="${1:-ALTER}"
  case "$verb" in ALTER | CREATE) ;; *) echo "rl_pg_apply_role_password: bad verb" >&2; return 2 ;; esac
  pw=$(rl_pg_read_password) || return 1
  {
    cat <<'SQL'
\getenv rl_pw RL_PG_NEW_PASSWORD
SET log_min_error_statement = panic;
SET log_statement = 'none';
SET pg_stat_statements.track_utility = off;
SET password_encryption = 'scram-sha-256';
SQL
    printf "%s ROLE raid_ledger WITH LOGIN PASSWORD :'rl_pw';\n" "$verb"
  } | RL_PG_NEW_PASSWORD="$pw" "$RL_SU_EXEC" postgres psql -v ON_ERROR_STOP=1 -qX -d postgres
}

# rl_pg_url_is_embedded_default <url>: true for a DATABASE_URL that reaches
# the embedded DB with the pre-ROK-2341 constant password (raid_ledger /
# raid_ledger, localhost / 127.0.0.1 / [::1], port 5432 or none, database
# raid_ledger, any query string). Sets RL_PG_URL_SCHEME/HOST/PORT/QUERY.
rl_pg_url_is_embedded_default() {
  local re='^(postgres|postgresql)://raid_ledger:raid_ledger@(localhost|127\.0\.0\.1|\[::1\])(:5432)?/raid_ledger(\?.*)?$'
  [[ "$1" =~ $re ]] || return 1
  RL_PG_URL_SCHEME="${BASH_REMATCH[1]}"
  RL_PG_URL_HOST="${BASH_REMATCH[2]}"
  RL_PG_URL_PORT="${BASH_REMATCH[3]}"
  RL_PG_URL_QUERY="${BASH_REMATCH[4]}"
}

# rl_pg_resolve_database_url (app, start-api.sh): when DATABASE_URL is the
# baked default, or an operator copy of it aimed at the embedded DB with the
# old constant password, rebuilds it with the persisted password (hex needs
# no URL encoding; host, port and query kept) and exports it. Any other
# DATABASE_URL is left alone.
rl_pg_resolve_database_url() {
  local pw
  rl_pg_url_is_embedded_default "${DATABASE_URL:-}" || return 0
  pw=$(rl_pg_read_password) || return 1
  export DATABASE_URL="${RL_PG_URL_SCHEME}://raid_ledger:${pw}@${RL_PG_URL_HOST}${RL_PG_URL_PORT}/raid_ledger${RL_PG_URL_QUERY}"
  echo "🔑 DATABASE_URL: embedded Postgres password loaded from $RL_PG_PASSWORD_FILE"
}
