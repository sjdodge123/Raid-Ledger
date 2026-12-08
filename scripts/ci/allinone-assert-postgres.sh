#!/usr/bin/env bash
# Assert the PostgreSQL runtime inside a running, healthy allinone container
# (ROK-2439: PG16 now comes from the official postgres:16-alpine image instead
# of Alpine's postgresql16 package, so prove what that swap could break).
#
# Usage: allinone-assert-postgres.sh <container>
#
# Checks, in order:
#   - the server is PostgreSQL 16.x (server_version_num 160000..169999)
#   - listen_addresses is still localhost-only and jit is off
#   - pgvector is installed and computes a distance
#   - pg_stat_statements is preloaded and queryable
#   - system tzdata loads (named time zone conversion)
#   - amcheck: bt_index_check over every valid btree index in raid_ledger
#     (the extension is created for the check and dropped again)
#   - the in-image pg_dump writes a custom-format dump pg_restore can list
#     (what the pre-migration snapshot and Admin -> Backups rely on)
#
# Run it after allinone-wait-healthy.sh. Used by container-startup and
# container-release-upgrade in .github/workflows/ci.yml.
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "usage: $0 <container>" >&2
  exit 2
fi
c="$1"

# Query as the app's role over TCP, exactly as the API connects.
q() { docker exec "$c" sh -c "psql \"\$DATABASE_URL\" -v ON_ERROR_STOP=1 -tAc \"$1\""; }
# Query as the postgres superuser over the unix socket.
qsu() { docker exec "$c" su-exec postgres psql -d raid_ledger -v ON_ERROR_STOP=1 -tA "$@"; }
fail() { echo "❌ $*"; exit 1; }

num=$(q "SHOW server_version_num")
ver=$(q "SHOW server_version")
case "$num" in ''|*[!0-9]*) fail "could not read server_version_num (got '$num')" ;; esac
{ [ "$num" -ge 160000 ] && [ "$num" -lt 170000 ]; } || fail "server is $ver ($num), expected PostgreSQL 16.x"
echo "✅ server PostgreSQL $ver"

listen=$(q "SHOW listen_addresses")
[ "$listen" = "localhost" ] || fail "listen_addresses is '$listen', expected 'localhost'"
jit=$(q "SHOW jit")
[ "$jit" = "off" ] || fail "jit is '$jit', expected 'off'"
echo "✅ listen_addresses=localhost, jit=off"

vext=$(q "SELECT extversion FROM pg_extension WHERE extname = 'vector'")
[ -n "$vext" ] || fail "pgvector extension is not installed in raid_ledger"
vdist=$(q "SELECT '[1,2,3]'::vector <-> '[1,2,4]'::vector")
[ "$vdist" = "1" ] || fail "pgvector L2 distance returned '$vdist', expected 1"
vso=$(q "SELECT default_version FROM pg_available_extensions WHERE name = 'vector'")
[ "$vso" = "${EXPECTED_PGVECTOR:-0.7.4}" ] || fail "pgvector shipped version is '$vso', expected ${EXPECTED_PGVECTOR:-0.7.4} (the donor stage's PGVECTOR_VERSION)"
[ "$vext" = "$vso" ] || echo "⚠️  pgvector installed=$vext differs from shipped=$vso (an older volume; ALTER EXTENSION vector UPDATE brings it up)"
echo "✅ pgvector installed=$vext available=$vso"

# Superuser: the app role lacks pg_read_all_settings for this GUC.
preload=$(qsu -c "SHOW shared_preload_libraries")
case ",$preload," in *pg_stat_statements*) ;; *) fail "pg_stat_statements not preloaded (shared_preload_libraries='$preload')" ;; esac
q "SELECT count(*) FROM pg_stat_statements" >/dev/null || fail "pg_stat_statements view is not queryable"
echo "✅ pg_stat_statements preloaded and queryable"

tz=$(q "SELECT to_char(timestamptz '2026-07-01 12:00:00+00' AT TIME ZONE 'America/New_York', 'HH24')")
[ "$tz" = "08" ] || fail "named time zone conversion returned '$tz', expected 08 (tzdata missing?)"
echo "✅ system tzdata loads"

qsu -c "CREATE EXTENSION IF NOT EXISTS amcheck" >/dev/null
checked=$(qsu -c "SELECT count(*) FROM (SELECT bt_index_check(c.oid) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am a ON a.oid = c.relam WHERE a.amname = 'btree' AND c.relpersistence <> 't' AND i.indisvalid AND i.indisready) s") \
  || { qsu -c "DROP EXTENSION IF EXISTS amcheck" >/dev/null || true; fail "amcheck bt_index_check reported a problem"; }
qsu -c "DROP EXTENSION IF EXISTS amcheck" >/dev/null
case "$checked" in ''|*[!0-9]*|0) fail "amcheck checked '$checked' btree indexes, expected at least 1" ;; esac
echo "✅ amcheck: $checked btree indexes verified"

docker exec "$c" sh -c 'f=/tmp/rl-assert-pg.dump; pg_dump --format=custom --no-owner --no-privileges --file="$f" "$DATABASE_URL" && test -s "$f" && pg_restore --list "$f" >/dev/null && rm -f "$f"' \
  || fail "in-image pg_dump / pg_restore --list failed"
dumpver=$(docker exec "$c" pg_dump --version)
echo "✅ $dumpver wrote a dump pg_restore can read"
