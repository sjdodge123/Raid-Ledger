#!/usr/bin/env bash
# Shared side of the infra deploy lock (autodeploy design §3.3). Sourced.
#
# rl-infra/autodeploy/autodeploy.sh (and deploy.sh) hold
# state/deploy-lock/infra-deploy.lock EXCLUSIVELY while they re-check
# idleness and apply. task-start stamps the task json immediately (so the MCP
# dispatch call never waits — its ssh timeout is 60 s, Codex P1 / review M2);
# the task's detached SUPERVISOR then waits for a SHARED lock on the same file
# before it runs anything. A deploy's idle check (under its exclusive lock)
# therefore either sees the task json, or the task waits for the deploy.
# The lock lives outside state/locks, which runners mount rw (review M1). No
# runner mounts it; the dashboard (state/ ro) and gc-sweeper (state/ rw) see
# all of state/ and could open it, but both run trusted main code (review N4).
#
# Never a deadlock:
#   - lock file absent/unreadable (autodeploy not installed) or no flock(1)
#     → run immediately (DEPLOY_LOCK_OUTCOME=skipped);
#   - flock locks die with their holder, so a crashed deploy leaves no stale
#     lock — the waiter proceeds as soon as the process is gone;
#   - a hung deploy: after RL_DEPLOY_LOCK_WAIT_SECONDS (1500, i.e. longer
#     than the unit's TimeoutStartSec=20min, which kills a hung deploy first)
#     the task runs anyway with a warning (DEPLOY_LOCK_OUTCOME=timeout).
# Only a read fd is opened, so rl-agent needs no write access to the file.

DEPLOY_LOCK_FILE="${RL_DEPLOY_LOCK_FILE:-${RL_STATE_DIR:-/srv/rl-infra/state}/deploy-lock/infra-deploy.lock}"
DEPLOY_LOCK_WAIT="${RL_DEPLOY_LOCK_WAIT_SECONDS:-1500}"
# shellcheck disable=SC2034  # read by the caller (task-start audits a timeout)
DEPLOY_LOCK_OUTCOME=""

# deploy_lock::run <cmd...> — run <cmd> holding the shared lock; returns its rc.
# shellcheck disable=SC2034
deploy_lock::run() {
    local rc
    DEPLOY_LOCK_OUTCOME=skipped
    if [[ ! -r "$DEPLOY_LOCK_FILE" ]] || ! command -v flock >/dev/null 2>&1 \
        || ! exec 7<"$DEPLOY_LOCK_FILE"; then
        "$@"
        return
    fi
    if flock -s -w "$DEPLOY_LOCK_WAIT" 7; then
        DEPLOY_LOCK_OUTCOME=acquired
    else
        DEPLOY_LOCK_OUTCOME=timeout
        echo "warning: an rl-infra deploy still holds $DEPLOY_LOCK_FILE after ${DEPLOY_LOCK_WAIT}s — starting anyway" >&2
    fi
    "$@"
    rc=$?
    exec 7<&-
    return "$rc"
}
