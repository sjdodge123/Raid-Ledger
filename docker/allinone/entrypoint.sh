#!/bin/bash
set -e

# ROK-2341: /data is app-owned, so app can replace /data/logs (or another
# app-owned dir) with a symlink. These checks run BEFORE the first mkdir: a
# dangling symlink makes `mkdir -p` fail with "File exists", and set -e would
# then abort every boot before any later remediation could run.
# /data/logs is never legitimately a symlink, so any symlink there is removed.
if [ -L /data/logs ]; then
  echo "⚠️  ROK-2341: /data/logs was a symlink — removed"
  rm -f /data/logs
fi
# An operator may point these at another mount on purpose, so only a dangling
# symlink (the boot-loop case) is removed; chown -Rh below never follows one.
for d in /data/backups /data/avatars /data/uploads; do
  if [ -L "$d" ] && [ ! -e "$d" ]; then
    echo "⚠️  ROK-2341: $d was a dangling symlink — removed"
    rm -f "$d"
  fi
done

# Ensure /data subdirectories exist and have correct ownership
# (volume mounts may arrive as root-owned empty dirs). /data/logs and
# /data/backups are created further down, after the symlink checks above.
mkdir -p /data/postgresql /data/redis /data/ollama/models
chown -R postgres:postgres /data/postgresql
chown -R redis:redis /data/redis

# ROK-2341: /data and /data/logs are owned by `app`, so the app user can swap
# any entry in them for a symlink (or hard link) to a root-owned file such as
# /etc/supervisor.d/raid-ledger.ini. A root step that then touches, chmods,
# chowns or appends to that path follows the link and hands `app` root on the
# next restart, undoing ROK-1036. Every root step below on an app-writable path
# goes through a check first. No app process runs yet (supervisord starts at
# the end of this script), so a check and the step after it cannot race.
# Files are created as root with O_EXCL (`set -C`), which refuses a symlink,
# rather than via su-exec app: on a NAS bind mount that defeats chown, su-exec
# would fail here with a bare error before the friendly FATAL probe below.

# not_plain_file <path>: true when <path> exists as anything but a regular file
# with a single link (a symlink, a hard link, a directory, a fifo...).
# Fail-safe: only a symlink, a non-regular file or a link count stat actually
# reports above 1 counts. If stat itself fails the hard-link check is skipped
# with a warning, so a missing applet cannot FATAL every existing install.
not_plain_file() {
  local links
  [ -L "$1" ] && return 0
  [ -e "$1" ] || return 1
  [ -f "$1" ] || return 0
  links=$(stat -c %h "$1" 2>/dev/null) || links=""
  case "$links" in
    1) return 1 ;;
    '' | *[!0-9]*)
      echo "⚠️  ROK-2341: could not read the link count of $1 — hard-link check skipped" >&2
      return 1 ;;
    *) return 0 ;;
  esac
}

# prepare_log_file <path> <owner:group> <mode>: logs are disposable, so a
# non-plain entry is removed and an empty file created in its place.
prepare_log_file() {
  if not_plain_file "$1"; then
    echo "⚠️  ROK-2341: $1 was not a plain file (symlink or hard link?) — removed"
    rm -rf "$1"
  fi
  [ -e "$1" ] || ( set -C; : > "$1" )
  chown -h "$2" "$1"
  chmod "$3" "$1"
}

# ROK-1036: prepare app-owned filesystem state. The API now runs as `app`
# (UID 1001) and needs write access to logs, backups, avatars, uploads, and
# the persisted JWT secret. Runs synchronously before supervisord so the
# child processes never observe a half-chowned tree.
# ROK-2341: /data/logs itself must be a real directory — root creates and
# chowns files in it and the nginx master (root) opens its logs there. Its
# symlink check runs at the very top of this script, before the first mkdir.
mkdir -p /data/logs /data/backups/daily /data/backups/migrations /data/avatars /data/uploads/branding
# Nothing legitimately symlinks inside /data/logs.
find /data/logs -maxdepth 1 -type l -exec rm -f {} \;
# -h: never follow a symlink (busybox -R already uses lchown; -h makes it explicit).
chown -Rh app:app /data/logs /data/backups /data/avatars /data/uploads || true

# /data parent must be app-writable so the API can CREATE new files at
# runtime (the ROK-1035 re-encryption sentinel `.jwt_secret_migrated` is
# created by `api/scripts/docker-entrypoint.sh` after the migration runs;
# `app` cannot otherwise add new files because Docker's `VOLUME /data`
# declaration leaves the parent root-owned). Subdirs retain their own
# ownership (postgres/redis/etc — not affected).
chown app:app /data

# ROK-1035 .jwt_secret: pre-create as root so the existing root:root 600 file
# on upgraded volumes flips to app:app 600 without start-api.sh needing
# parent-directory write permission. chmod 600 matches start-api.sh's
# invariant. The redirect that start-api.sh performs
# (`printf '%s' "$JWT_SECRET" > /data/.jwt_secret`) overwrites the existing
# app-owned file without touching the parent directory.
# ROK-2341: the secret is not disposable, so a non-plain entry stops the boot
# instead of being deleted.
if not_plain_file /data/.jwt_secret; then
  echo "❌ FATAL: /data/.jwt_secret is not a plain file (a symlink or hard link?)."
  echo "   Boot steps run as root and would follow it. Inspect it, move the real"
  echo "   secret back to a plain /data/.jwt_secret, then start the container again."
  echo "   For a hard link (e.g. a volume copied with cp -al), break it with:"
  echo "   cp /data/.jwt_secret /tmp/s && rm /data/.jwt_secret && mv /tmp/s /data/.jwt_secret"
  exit 1
fi
[ -e /data/.jwt_secret ] || ( set -C; : > /data/.jwt_secret )
chown -h app:app /data/.jwt_secret
chmod 600 /data/.jwt_secret

# ROK-2341 (L3170): the embedded Postgres no longer trusts every local
# connection. /data/.pg_password holds a random password for raid_ledger
# (app:app 0600, refused when it is a symlink or hard link, like .jwt_secret);
# start-api.sh puts it into DATABASE_URL. Helpers: docker/allinone/pg-auth.sh.
# shellcheck source=pg-auth.sh
. /app/pg-auth.sh
rl_pg_ensure_password_file || exit 1

# ROK-1035 .jwt_secret_migrated: this is the re-encryption sentinel —
# `docker-entrypoint.sh:32` skips the migration block when the file exists,
# so we MUST NOT pre-create it. Only fix ownership if a previous boot
# already wrote it (pre-ROK-1036 upgrade after ROK-1035 already ran).
# ROK-2341: a symlink there is removed (the re-encryption attempt it guards is
# idempotent); chown -h never follows one.
[ -L /data/.jwt_secret_migrated ] && rm -f /data/.jwt_secret_migrated
[ -f /data/.jwt_secret_migrated ] && chown -h app:app /data/.jwt_secret_migrated || true

# ROK-1164: nginx.log is no longer written (nginx logs to nginx-access.log /
# nginx-error.log). Remove the empty placeholder earlier images left behind;
# keep it if it holds anything.
[ -s /data/logs/nginx.log ] || rm -f /data/logs/nginx.log

# Log files the services append to. ROK-2341: every one is owned by `app` so
# logrotate and the supervisor event listener can run as `app` instead of root:
# - api.log: the api program's tee runs as app.
# - postgresql.log: the postgres program's tee now runs as app (su-exec).
# - redis.log: the redis program (tee included) runs as redis; app:redis 0660
#   lets it append through the group (app is in the redis group, ROK-840).
# - nginx-*.log: opened by the root nginx master; pre-created app-owned so
#   logrotate (app) can truncate them from the first boot.
# - supervisor-events.log: the event listener now runs as app.
prepare_log_file /data/logs/api.log app:app 0644
prepare_log_file /data/logs/postgresql.log app:app 0644
prepare_log_file /data/logs/redis.log app:redis 0660
prepare_log_file /data/logs/nginx-access.log app:app 0644
prepare_log_file /data/logs/nginx-error.log app:app 0644
prepare_log_file /data/logs/supervisor-events.log app:app 0644

# Diagnostic block — one `docker logs` look answers "did chown run?".
echo "🔒 PRIVILEGE DROP: filesystem prepared for app (UID 1001)"
echo "   /data/logs          → $(ls -ld /data/logs    | awk '{print $3":"$4}')"
echo "   /data/backups       → $(ls -ld /data/backups | awk '{print $3":"$4}')"
echo "   /data/avatars       → $(ls -ld /data/avatars | awk '{print $3":"$4}')"
echo "   /data/uploads       → $(ls -ld /data/uploads | awk '{print $3":"$4}')"
echo "   .jwt_secret owner   → $(ls -l /data/.jwt_secret 2>/dev/null | awk '{print $3":"$4}' || echo 'not yet created')"
echo "   /tmp/redis.sock     → $(ls -la /tmp/redis.sock 2>/dev/null || echo 'not yet created')"
echo "   app user groups     → $(id app)"

# ROK-1576: fail fast when /data is NOT writable by `app` (uid 1001). Host-folder
# bind mounts on NAS devices (Synology DSM ACLs, unRAID) silently defeat the
# chown above — migrations run, then the API hits "Permission denied" creating
# /data/.jwt_secret_migrated, exits 1, and supervisor restarts it every ~4s
# forever while the container just reports "unhealthy". Probe AS the app user
# (root can write anything, so a root-side test proves nothing) and refuse to
# start rather than hand the operator a crash loop.
# Each directory is probed by CREATING a file in it, not `test -w`: an ACL can
# report a directory writable while refusing new entries, and start-api.sh
# creates /data/.jwt_secret_migrated in /data itself (Codex, ROK-1576).
if [ ! -x /sbin/su-exec ]; then
  # A broken image layer must not be reported as a /data permission problem.
  echo "⚠️  su-exec missing — skipping the /data writability probe"
fi
UNWRITABLE=""
[ -x /sbin/su-exec ] && for probe_path in /data /data/logs /data/backups /data/avatars /data/uploads; do
  /sbin/su-exec app sh -c "f=\"$probe_path/.rl-write-probe.\$\$\"; : > \"\$f\" && rm -f \"\$f\"" 2>/dev/null \
    || UNWRITABLE="$UNWRITABLE $probe_path"
done
[ -x /sbin/su-exec ] && { /sbin/su-exec app sh -c "test -w /data/.jwt_secret" 2>/dev/null || UNWRITABLE="$UNWRITABLE /data/.jwt_secret"; }
[ -x /sbin/su-exec ] && { /sbin/su-exec app sh -c "test -r /data/.pg_password" 2>/dev/null || UNWRITABLE="$UNWRITABLE /data/.pg_password"; }
if [ -n "$UNWRITABLE" ]; then
  echo ""
  echo "❌ FATAL: /data is not writable by the app user (uid 1001)."
  echo "   Not writable:$UNWRITABLE"
  echo "   This happens with host-folder bind mounts on NAS devices (Synology DSM ACLs, unRAID, …):"
  echo "   the container's chown does not stick, and the API would crash-loop."
  echo "   Fix (pick one), then start the container again:"
  echo "     • use a named Docker volume:   -v raid-ledger-data:/data      (recommended)"
  echo "     • or make the folder writable: chmod -R a+rwX /path/to/your/host/folder"
  echo "   Docs: README → Quick Deploy → Portainer / Synology"
  echo ""
  exit 1
fi
echo "   /data writable by app → yes"

# Initialize database on first run. A fresh initdb is already peer + scram
# and init-db.sh sets the role password itself (ROK-2341).
RL_PG_FRESH_INIT=0
[ -s "${PGDATA}/PG_VERSION" ] || RL_PG_FRESH_INIT=1
/app/init-db.sh

# ROK-1036: ensure postgres extensions on existing volumes. init-db.sh handles
# fresh installs; existing volumes (PG_VERSION present) skipped that path and
# start-api.sh can no longer install extensions (it now runs as `app` and
# cannot `su-exec`). Start postgres temporarily on the standard socket path,
# create extensions idempotently, stop cleanly — all before supervisord
# launches `[program:postgres]`.
if [ -s "${PGDATA}/PG_VERSION" ]; then
  echo "🔍 Ensuring postgres extensions (vector, pg_stat_statements) and grants..."
  /sbin/su-exec postgres pg_ctl -D "${PGDATA}" \
    -o "-k /run/postgresql -c log_min_messages=FATAL" -w start
  /sbin/su-exec postgres psql -v ON_ERROR_STOP=1 -qt -d raid_ledger \
    -c "CREATE EXTENSION IF NOT EXISTS vector;" \
    -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements;" \
    -c "GRANT EXECUTE ON FUNCTION pg_stat_statements_reset(oid, oid, bigint) TO raid_ledger;"
  # ROK-2341 (L3170), idempotent: every boot that is not a fresh initdb
  # re-applies /data/.pg_password to raid_ledger (milliseconds). Gating it on
  # "file new this boot" or "pg_hba still trusts" lost the password for good
  # when that one boot died before the apply (stop, power loss, a FATAL).
  # A volume whose pg_hba.conf still trusts (initdb'd before ROK-2341) gets the
  # pg_hba.conf swap once Postgres is stopped.
  RL_PG_HARDEN_HBA=0
  if rl_pg_hba_needs_hardening; then RL_PG_HARDEN_HBA=1; fi
  if [ "$RL_PG_FRESH_INIT" = 0 ]; then
    if ! rl_pg_apply_role_password; then
      echo "❌ FATAL: could not set the raid_ledger password from /data/.pg_password"
      /sbin/su-exec postgres pg_ctl -D "${PGDATA}" -m fast -w stop || true
      exit 1
    fi
    echo "🔑 Postgres: raid_ledger password applied from /data/.pg_password"
  fi
  /sbin/su-exec postgres pg_ctl -D "${PGDATA}" -m fast -w stop
  if [ "$RL_PG_HARDEN_HBA" = 1 ]; then rl_pg_write_hardened_hba || exit 1; fi
  echo "✅ Extensions and grants ensured"
fi

# Resolve nginx listen port from $PORT (Render injects PORT=10000)
export NGINX_PORT="${PORT:-80}"
envsubst '${NGINX_PORT}' < /etc/nginx/http.d/default.conf.template > /etc/nginx/http.d/default.conf

# Start all services via supervisor
exec supervisord -c /etc/supervisor.d/raid-ledger.ini
