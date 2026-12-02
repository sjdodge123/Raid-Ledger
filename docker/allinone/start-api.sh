#!/bin/bash
set -e

# ROK-1036: identity + write-permission diagnostic at the very top.
echo "🔒 API running as: $(id)"
echo "   Can write /data/logs:    $(test -w /data/logs    && echo 'yes' || echo 'NO — PERMISSION DENIED')"
echo "   Can write /data/backups: $(test -w /data/backups && echo 'yes' || echo 'NO — PERMISSION DENIED')"
echo "   Can write /data/avatars: $(test -w /data/avatars && echo 'yes' || echo 'NO — PERMISSION DENIED')"
echo "   Can write /data/uploads: $(test -w /data/uploads && echo 'yes' || echo 'NO — PERMISSION DENIED')"
echo "   Redis socket readable:   $(test -r /tmp/redis.sock && echo 'yes' || echo 'not yet / NO')"

# ROK-1576: a "NO — PERMISSION DENIED" above always ended in a supervisor crash
# loop (the API dies creating /data/.jwt_secret_migrated a minute later), so
# stop here instead. entrypoint.sh normally catches this first and prints the
# full explanation; this is the race-proof backstop.
for probe_path in /data /data/logs /data/backups /data/avatars /data/uploads /data/.jwt_secret; do
  if [ ! -w "$probe_path" ]; then
    echo "❌ FATAL: $probe_path is not writable by the app user (uid 1001) — see the FATAL block at the top of the log (README → Quick Deploy → Portainer / Synology)."
    exit 1
  fi
done

# Wait for PostgreSQL to be ready (TCP probe; `app` cannot `su-exec postgres`).
# Probe as the `raid_ledger` role (created by init-db.sh) so `pg_isready` does
# not default to the OS user (`app`), which has no Postgres role.
echo "⏳ Waiting for PostgreSQL..."
until pg_isready -h localhost -U raid_ledger -d raid_ledger -q; do
  sleep 1
done
echo "✅ PostgreSQL is ready"

# ROK-2341 (L3170): the embedded role's password lives in /data/.pg_password.
# With the baked default DATABASE_URL, swap it in (exported, never on an
# argv); an operator-set DATABASE_URL is left alone.
# shellcheck source=pg-auth.sh
. /app/pg-auth.sh
rl_pg_resolve_database_url || exit 1

# Wait for Redis to be ready (Unix socket)
echo "⏳ Waiting for Redis..."
until redis-cli -s /tmp/redis.sock ping > /dev/null 2>&1; do
  sleep 1
done
echo "✅ Redis is ready"

# ── JWT_SECRET resolution (ROK-1035, ROK-1292) ────────────────────
# Priority: 1) env var (must NOT be a known dev default — fail fast)
#           2) /data/.jwt_secret file exists & non-empty → read it
#           3) generate new secret, persist to /data/.jwt_secret
# Known dev defaults rejected by both guards below — keep in sync with
# api/scripts/docker-entrypoint.sh and docker-compose.yml.
HARDCODED_DEFAULTS="raid-ledger-default-secret-change-in-production dev-secret-change-in-prod"

is_known_default() {
  for d in $HARDCODED_DEFAULTS; do
    [ "$1" = "$d" ] && return 0
  done
  return 1
}

# ROK-1292: fail fast if env var is explicitly a known default.
# (Original ROK-1035 code fell through to file/generate which silently
# overwrote JWT_SECRET — the post-resolution guard then checked the *new*
# random value and never fired. Net effect pre-ROK-1292: known-bad env
# var was accepted in practice.)
if [ -n "$JWT_SECRET" ] && is_known_default "$JWT_SECRET"; then
  echo "❌ FATAL: JWT_SECRET is still an insecure hardcoded default ($JWT_SECRET)."
  echo "   Remove the env var override or set a real secret."
  exit 1
fi

if [ -n "$JWT_SECRET" ]; then
  echo "🔑 JWT_SECRET: using explicit env var"
elif [ -s /data/.jwt_secret ]; then
  # ROK-1036: `-s` instead of `-f` because entrypoint.sh pre-touches the
  # file as root + chown to app (the parent /data is root-owned by VOLUME
  # so app cannot create files directly under it). An empty pre-touched
  # file falls through to the generation path.
  export JWT_SECRET=$(cat /data/.jwt_secret)
  echo "🔑 JWT_SECRET: loaded from /data/.jwt_secret"
else
  export JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64'))")
  printf '%s' "$JWT_SECRET" > /data/.jwt_secret
  chmod 600 /data/.jwt_secret
  echo "🔑 JWT_SECRET: generated new secret → /data/.jwt_secret"
fi

# Guard: catch a /data/.jwt_secret file that was pre-populated with an
# insecure historical literal (legacy install before ROK-1035).
if is_known_default "$JWT_SECRET"; then
  echo "❌ FATAL: JWT_SECRET loaded from /data/.jwt_secret is an insecure hardcoded default."
  echo "   Delete /data/.jwt_secret and restart to generate a new one."
  exit 1
fi

# Auto-derive CORS_ORIGIN for all-in-one image if not explicitly set (ROK-1697).
# An explicit CORS_ORIGIN wins — including an explicit "auto" (same-origin on
# every hostname; the fleet passes it because an env answers on several hosts).
# Unset: ask the platform public-URL resolver (PUBLIC_URL / RENDER_EXTERNAL_URL /
# RAILWAY_PUBLIC_DOMAIN / FLY_APP_NAME / APP_URL / HEROKU_APP_DEFAULT_DOMAIN_NAME
# — the same one the API logs at boot). Nothing resolved → "auto". A resolver
# crash only warns: it must never stop boot.
CORS_ORIGIN_EXPLICIT=0
if [ -n "$CORS_ORIGIN" ]; then
  CORS_ORIGIN_EXPLICIT=1
  echo "🌐 CORS_ORIGIN: $CORS_ORIGIN"
else
  RESOLVED_PUBLIC_URL=""
  if RESOLVED_PUBLIC_URL="$(node /app/dist/scripts/resolve-public-url.js)"; then
    :
  else
    echo "⚠️  resolve-public-url exited non-zero — using CORS_ORIGIN=auto"
    RESOLVED_PUBLIC_URL=""
  fi
  if [ -n "$RESOLVED_PUBLIC_URL" ]; then
    export CORS_ORIGIN="$RESOLVED_PUBLIC_URL"
    echo "🌐 CORS_ORIGIN derived from platform public URL: $CORS_ORIGIN"
  else
    export CORS_ORIGIN="auto"
    echo "🌐 CORS_ORIGIN: $CORS_ORIGIN"
  fi
fi

# Auto-derive CLIENT_URL when the deployer did not set it (ROK-1697).
# Precedence: 1) explicit CLIENT_URL — always authoritative, never touched
#             2) concrete CORS_ORIGIN — explicit, or derived from the platform
#                public-URL resolver above
#             3) nothing — CORS_ORIGIN is "auto" or "*" (NAS default) → leave
#                CLIENT_URL unset for ClientUrlSeederService
# Step 2 covers resolver-derived origins too (operator ruling 2026-10-30): the
# /lineups socket.io gateway reads process.env.CLIENT_URL at module load and
# falls back to '*' without it, so a Render/PaaS deploy needs a real origin.
if [ -z "$CLIENT_URL" ] && [ -n "$CORS_ORIGIN" ] && [ "$CORS_ORIGIN" != "auto" ] && [ "$CORS_ORIGIN" != "*" ]; then
  export CLIENT_URL="$CORS_ORIGIN"
  if [ "$CORS_ORIGIN_EXPLICIT" = "1" ]; then
    echo "🔗 CLIENT_URL derived from CORS_ORIGIN: $CLIENT_URL"
  else
    echo "🔗 CLIENT_URL derived from platform public URL: $CLIENT_URL"
  fi
fi

# Run entrypoint (migrations, admin bootstrap, seeding)
cd /app
exec /usr/local/bin/docker-entrypoint.sh node /app/dist/src/main.js
