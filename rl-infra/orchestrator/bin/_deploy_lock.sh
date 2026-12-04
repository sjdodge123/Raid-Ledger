#!/usr/bin/env bash
# Shared side of the infra deploy lock (autodeploy design §3.3). Sourced.
#
# rl-infra/autodeploy/autodeploy.sh holds state/locks/infra-deploy.lock
# EXCLUSIVELY while it re-checks idleness and applies a deploy. task-start
# stamps a task `running` under a SHARED lock on the same file, so a task that
# arrives mid-deploy waits for it (bounded) and the deploy's idle check can
# never miss a task that started during the apply.
#
# Never a deadlock:
#   - lock file absent/unreadable (autodeploy not installed) or no flock(1)
#     → run immediately (DEPLOY_LOCK_OUTCOME=skipped);
#   - flock locks die with their holder, so a crashed deploy leaves no stale
#     lock — the waiter proceeds as soon as the process is gone;
#   - a hung deploy: after RL_DEPLOY_LOCK_WAIT_SECONDS (300) the task runs
#     anyway with a stderr warning (DEPLOY_LOCK_OUTCOME=timeout); systemd's
#     TimeoutStartSec=20min kills the hung deploy itself.
# Only a read fd is opened, so rl-agent needs no write access to the file.

DEPLOY_LOCK_FILE="${RL_DEPLOY_LOCK_FILE:-${RL_STATE_DIR:-/srv/rl-infra/state}/locks/infra-deploy.lock}"
DEPLOY_LOCK_WAIT="${RL_DEPLOY_LOCK_WAIT_SECONDS:-300}"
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
