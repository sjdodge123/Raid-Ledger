#!/usr/bin/env bash
# One autodeploy cycle (design option A): deploy origin/main's rl-infra/ onto
# this VM when it changed and the fleet is idle. Runs ON the VM as `rl`.
#
#   cycle lock → pause switch → fetch → manual/branch/dirty-deploy hold →
#   tree compare → failed-sha memory → idle gate → export + pre-checks
#   (all network I/O, bounded) → INFRA DEPLOY LOCK (non-blocking) → re-check
#   deployed sha / pause / idle → apply → health → (rollback on failure) →
#   status.json + audit line
#
# The infra deploy lock is held only for the re-checks, apply, health and
# rollback — never for network I/O (review M2). task-start does not block
# on it: a task's detached supervisor waits for it before running.
#
# Exit 0 = nothing to do / held / deployed; 1 = a failure was recorded.
# Kill switch: touch /srv/rl-infra/state/autodeploy/paused
#
# Installed root-owned under /usr/local/libexec/rl-infra-autodeploy by
#   install.sh and run by systemd/rl-infra-autodeploy.{timer,path}.
# Follow-up (not built): provenance — `git verify-commit` of the target
#   against a pinned GitHub web-flow key (design §3.2 step 4).
set -uo pipefail

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$LIB_DIR/lib.sh"

mkdir -p "$AD_DIR" "$(dirname "$AD_LOCK")" || { ad::log "cannot create $AD_DIR"; exit 1; }

# One cycle at a time (timer + path unit can overlap).
exec 8>>"$AD_CYCLE_LOCK" || { ad::log "cannot open $AD_CYCLE_LOCK"; exit 1; }
flock -n 8 || { ad::log "another autodeploy cycle is running — skipping"; exit 0; }

if [[ -e "$AD_PAUSED" ]]; then
    ad::write_status paused "paused" 0
    exit 0
fi

held() { ad::write_status held "$1" 0; exit 0; }
read_deployed() {
    AD_DEPLOYED="$(tr -d '[:space:]' < "$AD_ROOT/.deployed_sha" 2>/dev/null)"
    DEPLOYED_SOURCE="$(tr -d '[:space:]' < "$AD_ROOT/.deployed_source" 2>/dev/null)"
}
# 0 when <file> is younger than the manual-deploy hold window.
within_hold() { [[ -e "$1" && -z "$(find "$1" -mmin "+$((AD_BRANCH_HOLD_HOURS * 60))" 2>/dev/null)" ]]; }
manual_in_progress() { within_hold "$AD_MANUAL_MARK" && held "manual_deploy_in_progress"; }

read_deployed
manual_in_progress

if ! AD_TARGET="$(ad::fetch)" || [[ -z "$AD_TARGET" ]]; then
    AD_TARGET=""
    ad::write_status error "fetch_failed" 0
    ad::audit error fetch_failed
    exit 1
fi

if [[ -z "$AD_DEPLOYED" ]]; then
    # No baseline to compare or roll back to: the operator runs deploy.sh once.
    held "no_deployed_sha"
fi

# Take the infra deploy lock without waiting; then make sure no manual deploy
# changed the VM since this cycle looked (deploy.sh takes the same lock).
take_deploy_lock() {
    local was="$AD_DEPLOYED|$DEPLOYED_SOURCE"
    exec 9>>"$AD_LOCK" || { ad::log "cannot open $AD_LOCK"; exit 1; }
    flock -n 9 || held "lock_busy"
    [[ -e "$AD_PAUSED" ]] && { ad::write_status paused "paused" 0; exit 0; }
    manual_in_progress
    read_deployed
    [[ "$AD_DEPLOYED|$DEPLOYED_SOURCE" == "$was" ]] || held "deployed_changed"
}

# A deliberate laptop deploy — of a branch, of commits main does not have, or
# of uncommitted edits (+dirty, even on main) — is respected until main
# contains it (never, for +dirty), or for AD_BRANCH_HOLD_HOURS.
ROLLBACK_OK=1 DIRTY=0
[[ "$DEPLOYED_SOURCE" == *+dirty ]] && DIRTY=1
if (( DIRTY )) || ! ad::has_commit "$AD_DEPLOYED" \
    || ! ad::git merge-base --is-ancestor "$AD_DEPLOYED" "$AD_TARGET" 2>/dev/null; then
    within_hold "$AD_ROOT/.deployed_sha" && held "manual_branch_deploy:${DEPLOYED_SOURCE:-unknown}"
    ad::has_commit "$AD_DEPLOYED" || ROLLBACK_OK=0
fi

T_TREE="$(ad::tree_of "$AD_TARGET")"
D_TREE="$(ad::tree_of "$AD_DEPLOYED")"
if (( ! DIRTY )) && [[ -n "$T_TREE" && "$T_TREE" == "$D_TREE" ]]; then
    # main moved without touching rl-infra/: restamp so rl_status stays honest.
    take_deploy_lock
    ad::stamp "$AD_TARGET" "${DEPLOYED_SOURCE:-autodeploy}"
    AD_DEPLOYED="$AD_TARGET"
    ad::write_status up_to_date "" 0
    exit 0
fi

ad::failed_has "$AD_TARGET" && held "previous_attempt_failed"

# Cheap early idle check (re-done under the lock): skip the export when busy.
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
# Export failures are network/transient: reported, never recorded as failed.
export_error() { ad::write_status error "$1" 0; ad::audit error "$1"; exit 1; }

WAS_WARM=0; ad::export_warm && WAS_WARM=1
ad::export_tree "$AD_TARGET" "$WORK/t" || export_error "export_failed"
if (( ROLLBACK_OK )); then
    ad::export_tree "$AD_DEPLOYED" "$WORK/d" || export_error "export_rollback_failed"
fi
if (( ! WAS_WARM )); then
    # A cold clone's exports may have used most of the unit's time budget:
    # mark it warm and deploy on the next tick (review N3).
    : > "$AD_EXPORT_WARM" 2>/dev/null || true
    held "export_warmed"
fi
TREE="$WORK/t/rl-infra"
if BAD="$(ad::syntax_check "$TREE")"; then :; else
    fail_precheck "precheck_syntax:$(echo "$BAD" | paste -sd, -)"
fi
MISSING="$(ad::missing_env_keys "$TREE" | paste -sd, -)"
# Held, not failed: once the operator adds the key the same sha deploys.
[[ -z "$MISSING" ]] || held "env_missing:$MISSING"
ad::compose_check "$TREE" || fail_precheck "precheck_compose"

# ---- infra deploy lock: re-check, apply, health, rollback (no network) ----
take_deploy_lock
if BUSY="$(ad::busy_reason)"; then
    held "busy:$BUSY"
fi

FOLLOWUPS="$(ad::followups "$AD_DEPLOYED" "$AD_TARGET")"
ad::write_status deploying "" 1
ad::audit started

if ad::apply "$TREE" "$AD_DEPLOYED" "$AD_TARGET" && ad::health; then
    ad::stamp "$AD_TARGET" autodeploy
    AD_DEPLOYED="$AD_TARGET"
    # Live now, so the operator owes these until they delete the line/file.
    ad::followups_add "$FOLLOWUPS"
    ad::write_status deployed "" 1
    ad::audit deployed
    exit 0
fi

# Failure: remember the sha (never retried), then put the previous tree back.
ad::failed_add "$AD_TARGET"
ad::log "deploy of $AD_TARGET failed — rolling back to $AD_DEPLOYED"
if (( ROLLBACK_OK )) \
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
