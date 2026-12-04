#!/usr/bin/env bash
# Wait until an allinone container answers /api/health with "status":"ok"
# through nginx on the host port, the way a user's browser reaches it.
#
# Usage: allinone-wait-healthy.sh <container> <host-port> <timeout-seconds>
#
# Exits 0 when healthy. Exits 1 (after dumping the container's docker logs and
# the tail of /data/logs/api.log) when the container stops or the timeout runs
# out. /api/health is the DB + Redis readiness probe, so "ok" proves the api
# reached Postgres (credentials and pg_hba included) and Redis's unix socket.
#
# Used by the container-release-upgrade job in .github/workflows/ci.yml
# (TDB:4842). Mirrors container-startup's poll loop: 1s interval, running
# check first, logs dumped on every failure path.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <container> <host-port> <timeout-seconds>" >&2
  exit 2
fi

container="$1"
port="$2"
timeout_s="$3"

dump_logs() {
  echo "─── docker inspect $container ───"
  docker inspect "$container" \
    --format '{{.State.Status}} (exit {{.State.ExitCode}}, restarts {{.RestartCount}})' 2>&1 || true
  echo "─── docker logs $container (tail 200) ───"
  docker logs "$container" --tail 200 2>&1 || true
  echo "─── /data/logs/api.log (tail 80) ───"
  docker exec "$container" tail -n 80 /data/logs/api.log 2>&1 || true
}

echo "Waiting for $container on 127.0.0.1:$port/api/health (max ${timeout_s}s)..."
for i in $(seq 1 "$timeout_s"); do
  running=$(docker inspect "$container" --format '{{.State.Running}}' 2>/dev/null || echo "false")
  if [ "$running" != "true" ]; then
    echo "❌ $container is not running"
    dump_logs
    exit 1
  fi
  if curl -fsS --max-time 5 "http://127.0.0.1:$port/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
    echo "✅ $container healthy after ${i}s"
    exit 0
  fi
  sleep 1
done

echo "❌ Timed out after ${timeout_s}s waiting for $container /api/health"
dump_logs
exit 1
