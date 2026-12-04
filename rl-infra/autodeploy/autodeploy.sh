#!/usr/bin/env bash
# One autodeploy cycle (design option A): deploy origin/main's rl-infra/ onto
# this VM when it changed and the fleet is idle. Runs ON the VM as `rl`.
#
#   lock → pause switch → fetch → branch-deploy hold → tree compare →
#   failed-sha memory → idle gate → pre-checks → apply → health →
#   (rollback on failure) → status.json + audit line
#
# Exit 0 = nothing to do / held / deployed; 1 = a failure was recorded.
# Kill switch: touch /srv/rl-infra/state/autodeploy/paused
#
# TODO(autodeploy part 2): systemd service/timer/path units + install.sh
#   (installs this + lib.sh root-owned under /usr/local/libexec, creates
#   state/autodeploy and the staging clone, enables the timer).
# TODO(autodeploy part 2): provenance — `git verify-commit` of the target
#   against the pinned GitHub web-flow key before anything else.
set -uo pipefail

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$LIB_DIR/lib.sh"

mkdir -p "$AD_DIR" "$(dirname "$AD_LOCK")" || { ad::log "cannot create $AD_DIR"; exit 1; }

# Exclusive deploy lock. TODO(autodeploy part 2): orchestrator/bin/task-start
# takes `flock -s -w 300` on this SAME file around stamping a task running, so
# the idle check below cannot race a task that starts mid-apply.
exec 9>>"$AD_LOCK" || { ad::log "cannot open $AD_LOCK"; exit 1; }
if ! flock -n 9; then
    ad::log "another deploy holds $AD_LOCK — skipping this tick"
    exit 0
fi

if [[ -e "$AD_PAUSED" ]]; then
    ad::write_status paused "paused" 0
    exit 0
fi

AD_DEPLOYED="$(tr -d '[:space:]' < "$AD_ROOT/.deployed_sha" 2>/dev/null)"
DEPLOYED_SOURCE="$(tr -d '[:space:]' < "$AD_ROOT/.deployed_source" 2>/dev/null)"

if ! AD_TARGET="$(ad::fetch)" || [[ -z "$AD_TARGET" ]]; then
    AD_TARGET=""
    ad::write_status error "fetch_failed" 0
    ad::audit error fetch_failed
    exit 1
fi

if [[ -z "$AD_DEPLOYED" ]]; then
    # No baseline to compare or roll back to: the operator runs deploy.sh once.
    ad::write_status held "no_deployed_sha" 0
    exit 0
fi

held() { ad::write_status held "$1" 0; exit 0; }

# A deliberate laptop deploy of a branch (or of commits main does not have
# yet) is respected until main contains it, or for AD_BRANCH_HOLD_HOURS.
ROLLBACK_OK=1
if ! ad::has_commit "$AD_DEPLOYED" || ! ad::git merge-base --is-ancestor "$AD_DEPLOYED" "$AD_TARGET" 2>/dev/null; then
    if [[ -z "$(find "$AD_ROOT/.deployed_sha" -mmin "+$((AD_BRANCH_HOLD_HOURS * 60))" 2>/dev/null)" ]]; then
        held "manual_branch_deploy:${DEPLOYED_SOURCE:-unknown}"
    fi
    ad::has_commit "$AD_DEPLOYED" || ROLLBACK_OK=0
fi

T_TREE="$(ad::tree_of "$AD_TARGET")"
D_TREE="$(ad::tree_of "$AD_DEPLOYED")"
if [[ -n "$T_TREE" && "$T_TREE" == "$D_TREE" ]]; then
    # main moved without touching rl-infra/: restamp so rl_status stays honest.
    ad::stamp "$AD_TARGET" "${DEPLOYED_SOURCE:-autodeploy}"
    AD_DEPLOYED="$AD_TARGET"
    ad::write_status up_to_date "" 0
    exit 0
fi

ad::failed_has "$AD_TARGET" && held "previous_attempt_failed"

if BUSY="$(ad::busy_reason)"; then
    held "busy:$BUSY"
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/rl-autodeploy.XXXXXX")" || exit 1
trap 'rm -rf "$WORK"' EXIT

fail_precheck() { # <reason> — nothing was applied, so there is nothing to roll back
    ad::failed_add "$AD_TARGET"
    ad::write_status failed "$1" 1
    ad::audit failed "$1"
    exit 1
}

ad::export_tree "$AD_TARGET" "$WORK/t" || fail_precheck "export_failed"
TREE="$WORK/t/rl-infra"
if BAD="$(ad::syntax_check "$TREE")"; then :; else
    fail_precheck "precheck_syntax:$(echo "$BAD" | paste -sd, -)"
fi
MISSING="$(ad::missing_env_keys "$TREE" | paste -sd, -)"
# Held, not failed: once the operator adds the key the same sha deploys.
[[ -z "$MISSING" ]] || held "env_missing:$MISSING"
ad::compose_check "$TREE" || fail_precheck "precheck_compose"

# shellcheck disable=SC2034  # read by ad::write_status
AD_FOLLOWUPS="$(ad::followups "$AD_DEPLOYED" "$AD_TARGET")"
ad::write_status deploying "" 1
ad::audit started

if ad::apply "$TREE" "$AD_DEPLOYED" "$AD_TARGET" && ad::health; then
    ad::stamp "$AD_TARGET" autodeploy
    AD_DEPLOYED="$AD_TARGET"
    ad::write_status deployed "" 1
    ad::audit deployed
    exit 0
fi

# Failure: remember the sha (never retried), then put the previous tree back.
ad::failed_add "$AD_TARGET"
ad::log "deploy of $AD_TARGET failed — rolling back to $AD_DEPLOYED"
if (( ROLLBACK_OK )) && ad::export_tree "$AD_DEPLOYED" "$WORK/d" \
    && ad::apply "$WORK/d/rl-infra" "$AD_TARGET" "$AD_DEPLOYED" && ad::health; then
    ad::stamp "$AD_DEPLOYED" "${DEPLOYED_SOURCE:-autodeploy}"
    ad::write_status rolled_back "deploy_failed" 1
    ad::audit rolled_back deploy_failed
    exit 1
fi
: > "$AD_PAUSED"
ad::write_status failed_rollback_failed "rollback_failed" 1
ad::audit failed_rollback_failed rollback_failed
exit 1
