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
#     (char(n) indexes an older 16.x built are REINDEXed first: PG 16.16)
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
# PostgreSQL 16.16 turned off btree deduplication for bpchar (release note:
# "Disable btree index de-duplication support for the bpchar data type").
# An index built by an older 16.x still has allequalimage=true in its
# metapage, so 16.16's bt_index_check raises "metapage incorrectly indicates
# that deduplication is safe" before it checks anything else. The release
# note scopes the wrong-result risk to unconstrained bpchar; char(n) values
# are padded to n, so equal values are bitwise equal and need only a REINDEX
# to clear the flag. Rebuild exactly those indexes (a REINDEX of a unique
# index re-proves uniqueness from the heap), then amcheck every index below.
# Any other error, or the flag on an unconstrained bpchar or expression key,
# still fails the assert.
rebuilt=$(docker exec -i "$c" su-exec postgres psql -d raid_ledger -v ON_ERROR_STOP=1 -tAq 2>&1 <<'SQL'
DO $do$
DECLARE r record; fixed text := '';
BEGIN
  FOR r IN
    SELECT i.indexrelid::regclass AS idx,
           bool_and(k.attnum > 0 AND coalesce(a.atttypmod, -1) > 0) AS all_sized
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_am am ON am.oid = c.relam AND am.amname = 'btree'
    CROSS JOIN LATERAL generate_subscripts(i.indclass, 1) AS s(n)
    JOIN pg_opclass oc ON oc.oid = i.indclass[s.n]
    CROSS JOIN LATERAL (SELECT i.indkey[s.n] AS attnum) k
    LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE s.n < i.indnkeyatts AND oc.opcintype = 'bpchar'::regtype
      AND c.relpersistence <> 't' AND i.indisvalid AND i.indisready
    GROUP BY i.indexrelid
  LOOP
    BEGIN
      PERFORM bt_index_check(r.idx);
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%metapage incorrectly indicates that deduplication is safe%' OR NOT r.all_sized THEN
        RAISE;
      END IF;
      EXECUTE format('REINDEX INDEX %s', r.idx);
      fixed := fixed || ' ' || r.idx::text;
    END;
  END LOOP;
  RAISE NOTICE 'rebuilt:%', fixed;
END
$do$;
SQL
) || { qsu -c "DROP EXTENSION IF EXISTS amcheck" >/dev/null || true; echo "$rebuilt"; fail "amcheck on bpchar indexes reported a problem"; }
rebuilt=$(printf '%s\n' "$rebuilt" | sed -n 's/.*rebuilt: *//p')
[ -z "$rebuilt" ] || echo "ℹ️  REINDEXed char(n) indexes built before PG 16.16's bpchar dedup change:$(printf ' %s' $rebuilt)"
checked=$(qsu -c "SELECT count(*) FROM (SELECT bt_index_check(c.oid) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am a ON a.oid = c.relam WHERE a.amname = 'btree' AND c.relpersistence <> 't' AND i.indisvalid AND i.indisready) s") \
  || { qsu -c "DROP EXTENSION IF EXISTS amcheck" >/dev/null || true; fail "amcheck bt_index_check reported a problem"; }
qsu -c "DROP EXTENSION IF EXISTS amcheck" >/dev/null
case "$checked" in ''|*[!0-9]*|0) fail "amcheck checked '$checked' btree indexes, expected at least 1" ;; esac
echo "✅ amcheck: $checked btree indexes verified"

docker exec "$c" sh -c 'f=/tmp/rl-assert-pg.dump; pg_dump --format=custom --no-owner --no-privileges --file="$f" "$DATABASE_URL" && test -s "$f" && pg_restore --list "$f" >/dev/null && rm -f "$f"' \
  || fail "in-image pg_dump / pg_restore --list failed"
dumpver=$(docker exec "$c" pg_dump --version)
echo "✅ $dumpver wrote a dump pg_restore can read"
