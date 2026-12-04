#!/usr/bin/env bash
# Helpers for autodeploy.sh (sourced, never executed). Every path and external
# command is env-overridable so scripts/test/rl-infra-autodeploy.test.sh can
# run a full cycle against a temp root, a local bare "origin" and PATH shims.
# Written for bash 3.2+ (the tests also run on macOS) — no mapfile, no assoc
# arrays, no empty-array expansions under set -u.
#
# Design: planning-artifacts/story-notes/overnight-2026-12-04/DESIGN-AUTODEPLOY.md
# option (A). Operator rulings applied 2026-12-04: deploy whenever idle (no
# window), never rebuild runners/docker-guard (listed as manual_followups),
# no Discord webhook.
# shellcheck disable=SC2034  # AD_* config is read by autodeploy.sh

AD_ROOT="${RL_INFRA_ROOT:-/srv/rl-infra}"
AD_SRC="${RL_AUTODEPLOY_SRC:-/srv/rl-infra-src}"
AD_REMOTE="${RL_AUTODEPLOY_REMOTE:-https://github.com/sjdodge123/Raid-Ledger.git}"
AD_BRANCH="${RL_AUTODEPLOY_BRANCH:-main}"
AD_STATE="${RL_STATE_DIR:-$AD_ROOT/state}"
AD_DIR="$AD_STATE/autodeploy"
AD_STATUS="$AD_DIR/status.json"
AD_FAILED="$AD_DIR/failed-shas"
AD_PAUSED="$AD_DIR/paused"
AD_LOCK="$AD_STATE/locks/infra-deploy.lock"
AD_PROC="${RL_PROC_DIR:-/proc}"
AD_RSYNC="${RL_AUTODEPLOY_RSYNC:-rsync}"
# A running task with no pid yet is parked in admission (≤ 5400 s); treat it
# as live for this long after its json was last written.
AD_PENDING_MAX_MIN="${RL_AUTODEPLOY_PENDING_MAX_MINUTES:-120}"
AD_BRANCH_HOLD_HOURS="${RL_AUTODEPLOY_BRANCH_HOLD_HOURS:-24}"
AD_HEALTH_TRIES="${RL_AUTODEPLOY_HEALTH_TRIES:-15}"
AD_HEALTH_SLEEP="${RL_AUTODEPLOY_HEALTH_SLEEP:-2}"
# Top-level entries of /srv/rl-infra that git never owns: never deleted.
AD_PROTECTED_TOP="state settings runners run .env .deployed_sha .deployed_source"

# Globals the cycle fills in; ad::write_status reads them.
AD_TARGET=""
AD_DEPLOYED=""
AD_FOLLOWUPS='[]'

ad::now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
ad::log() { echo "autodeploy: $*" >&2; }
ad::git() { git -C "$AD_SRC" "$@"; }

# One line per outcome in the orchestrator's audit log (same shape as
# _state.sh's audit::log, cmd = infra.autodeploy).
ad::audit() { # <outcome> [reason]
    mkdir -p "$AD_STATE" 2>/dev/null || true
    jq -nc --arg ts "$(ad::now)" --arg o "$1" --arg r "${2-}" \
        --arg t "$AD_TARGET" --arg d "$AD_DEPLOYED" \
        '{ts: $ts, cmd: "infra.autodeploy", outcome: $o, agent: "autodeploy",
          reason: (if $r == "" then null else $r end),
          target_sha: (if $t == "" then null else $t end),
          deployed_sha: (if $d == "" then null else $d end)}' \
        >> "$AD_STATE/audit.log" 2>/dev/null || true
}

# Atomic status write. Keeps last_success_at / last_attempt_at across runs.
# orchestrator/bin/_autodeploy_status.sh exposes it as rl status `autodeploy`;
# dashboard/autodeploy-banner.js turns it into the dashboard banner.
ad::write_status() { # <state> <reason|""> <attempted 0|1>
    local prev tmp
    mkdir -p "$AD_DIR" 2>/dev/null || return 0
    prev="$(jq -c 'if type == "object" then . else {} end' "$AD_STATUS" 2>/dev/null)"
    [[ -n "$prev" ]] || prev='{}'
    tmp="$AD_STATUS.tmp.$$"
    jq -n --argjson prev "$prev" --arg s "$1" --arg r "$2" --arg att "$3" \
        --arg now "$(ad::now)" --arg t "$AD_TARGET" --arg d "$AD_DEPLOYED" \
        --arg lf "$(tail -n 1 "$AD_FAILED" 2>/dev/null)" --argjson fu "$AD_FOLLOWUPS" \
        '{state: $s, held_reason: (if $r == "" then null else $r end),
          target_sha: (if $t == "" then null else $t end),
          deployed_sha: (if $d == "" then null else $d end),
          behind: ($t != "" and $d != "" and $t != $d),
          last_attempt_at: (if $att == "1" then $now else ($prev.last_attempt_at // null) end),
          last_success_at: (if $s == "deployed" then $now else ($prev.last_success_at // null) end),
          last_failed_sha: (if $lf == "" then null else $lf end),
          manual_followups: $fu, updated_at: $now}
        | .state_since = (if ($prev.state // null) == $s and ($prev.held_reason // null) == .held_reason
                          then ($prev.state_since // $now) else $now end)
        | .behind_since = (if .behind then ($prev.behind_since // $now) else null end)
        | .last_failure = (if ($s | IN("failed", "rolled_back", "failed_rollback_failed", "error"))
                           then {at: $now, state: $s, reason: .held_reason,
                                 sha: (if $s == "error" then null else .last_failed_sha end)}
                           else ($prev.last_failure // null) end)' > "$tmp" 2>/dev/null || { rm -f "$tmp"; return 0; }
    mv -f "$tmp" "$AD_STATUS" || rm -f "$tmp"
}

# Fetch origin/<branch> read-only over HTTPS into the staging clone; print it.
ad::fetch() {
    if ! ad::git rev-parse --git-dir >/dev/null 2>&1; then
        mkdir -p "$AD_SRC" && git init -q "$AD_SRC" || return 1
    fi
    if ad::git remote get-url origin >/dev/null 2>&1; then
        ad::git remote set-url origin "$AD_REMOTE" || return 1
    else
        ad::git remote add origin "$AD_REMOTE" || return 1
    fi
    ad::git fetch --quiet --filter=blob:none origin \
        "+refs/heads/$AD_BRANCH:refs/remotes/origin/$AD_BRANCH" >/dev/null 2>&1 || return 1
    ad::git rev-parse --verify -q "refs/remotes/origin/$AD_BRANCH^{commit}"
}

ad::has_commit() { [[ -n "$1" ]] && ad::git cat-file -e "$1^{commit}" 2>/dev/null; }
ad::tree_of() { ad::git rev-parse --verify -q "$1^{commit}:rl-infra" 2>/dev/null; }

# 0 when <sha> already failed once — one attempt per sha, never a retry loop.
ad::failed_has() { [[ -f "$AD_FAILED" ]] && grep -qxF "$1" "$AD_FAILED"; }
ad::failed_add() { mkdir -p "$AD_DIR" && echo "$1" >> "$AD_FAILED"; }

# Prints a reason and returns 0 when fleet work is in flight. Claims alone do
# not block: runners are never restarted by a deploy.
ad::busy_reason() {
    local f st pid id n
    for f in "$AD_STATE"/tasks/*.json; do
        [[ -f "$f" ]] || continue
        st="$(jq -r '.status // ""' "$f" 2>/dev/null)"
        [[ "$st" == "running" ]] || continue
        id="$(basename "$f" .json)"
        pid="$(jq -r '.pid // empty' "$f" 2>/dev/null)"
        if [[ "$pid" =~ ^[0-9]+$ ]]; then
            # /proc existence, not kill -0 (unreliable across pid namespaces).
            [[ -d "$AD_PROC/$pid" ]] && { echo "task:$id"; return 0; }
        elif [[ -n "$(find "$f" -mmin "-$AD_PENDING_MAX_MIN" 2>/dev/null)" ]]; then
            echo "task_pending:$id"; return 0
        fi
    done
    if [[ -f "$AD_STATE/admission.json" ]]; then
        n="$(jq -r '((.heavy_running // []) | length) + ((.heavy_waiting // []) | length)' \
            "$AD_STATE/admission.json" 2>/dev/null)"
        [[ "$n" =~ ^[0-9]+$ ]] || { echo "admission_unreadable"; return 0; }
        (( n > 0 )) && { echo "admission:$n"; return 0; }
    fi
    return 1
}

# Export <sha>'s rl-infra/ into <dest>/rl-infra.
ad::export_tree() { # <sha> <dest>
    mkdir -p "$2" && ad::git archive --format=tar "$1" rl-infra | tar -x -C "$2"
}

# bash -n every shell entry point in <tree>; prints the broken ones.
ad::syntax_check() { # <tree>
    local f bad=0
    for f in "$1"/orchestrator/bin/* "$1"/runner/*.sh "$1"/gc-sweeper/sweep.sh \
        "$1"/cli/rl "$1"/deploy.sh "$1"/deploy-apply.sh "$1"/autodeploy/*.sh; do
        [[ -f "$f" ]] || continue
        bash -n "$f" 2>/dev/null || { echo "${f#"$1"/}"; bad=1; }
    done
    [[ -f "$1/deploy-apply.sh" ]] || { echo "deploy-apply.sh (missing)"; bad=1; }
    return "$bad"
}

ad::compose_check() { # <tree>
    docker compose -f "$1/docker-compose.yml" --project-directory "$1" \
        --env-file "$AD_ROOT/.env" config -q >/dev/null 2>&1
}

# Names (never values) of keys required-env.txt lists that .env lacks.
ad::missing_env_keys() { # <tree>
    local req="$1/autodeploy/required-env.txt" key
    [[ -f "$req" ]] || return 0
    while IFS= read -r key || [[ -n "$key" ]]; do
        key="${key%%#*}"; key="$(printf '%s' "$key" | tr -d '[:space:]')"
        [[ -n "$key" ]] || continue
        [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "$key"; continue; }
        grep -Eq "^[[:space:]]*(export[[:space:]]+)?${key}=[^[:space:]]" \
            "$AD_ROOT/.env" 2>/dev/null || echo "$key"
    done < "$req"
}

# 0 when the repo path rl-infra/<rel> may be deleted from /srv/rl-infra.
ad::safe_rel() { # <repo path>
    local rel="${1#rl-infra/}" top
    [[ "$1" == rl-infra/* && -n "$rel" && "$rel" != /* ]] || return 1
    case "/$rel/" in */../*|*/./*) return 1 ;; esac
    top="${rel%%/*}"
    case " $AD_PROTECTED_TOP " in *" $top "*) return 1 ;; esac
    return 0
}

# Sync <tree> into /srv/rl-infra, then delete what git deleted between
# <from> and <to> (path-guarded; untracked VM state is never touched).
ad::sync_tree() { # <tree> <from-sha> <to-sha>
    local p
    "$AD_RSYNC" -rlt --no-perms --no-owner --no-group --omit-dir-times \
        --exclude='.git' "$1/" "$AD_ROOT/" >/dev/null || return 1
    ad::has_commit "$2" || return 0
    while IFS= read -r p; do
        [[ -n "$p" ]] || continue
        if ad::safe_rel "$p"; then rm -f "$AD_ROOT/${p#rl-infra/}"
        else ad::log "refusing to delete unsafe path: $p"; fi
    done < <(ad::git diff --name-only --diff-filter=D "$2" "$3" -- rl-infra/)
}

ad::apply() { # <tree> <from-sha> <to-sha>
    ad::sync_tree "$@" || return 1
    RL_INFRA_ROOT="$AD_ROOT" bash "$AD_ROOT/deploy-apply.sh"
}

ad::dashboard_healthy() {
    docker exec rl-dashboard node -e \
        "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" \
        >/dev/null 2>&1
}

ad::health() {
    local i
    for ((i = 1; i <= AD_HEALTH_TRIES; i++)); do
        if bash "$AD_ROOT/orchestrator/bin/status" 2>/dev/null | jq -e '.ok == true' >/dev/null 2>&1 \
            && ad::dashboard_healthy; then
            return 0
        fi
        (( i < AD_HEALTH_TRIES )) && sleep "$AD_HEALTH_SLEEP"
    done
    return 1
}

ad::stamp() { # <sha> <source>
    echo "$1" > "$AD_ROOT/.deployed_sha" && echo "$2" > "$AD_ROOT/.deployed_source"
}

# Follow-ups the autodeploy deliberately does NOT run (operator ruling: no
# runner/docker-guard rebuilds), as a JSON array of strings.
ad::followups() { # <from> <to>
    ad::has_commit "$1" || { echo '[]'; return 0; }
    ad::git diff --name-only "$1" "$2" -- rl-infra/ 2>/dev/null | sed 's#^rl-infra/##' | while IFS= read -r p; do
        case "$p" in
            runner/Dockerfile|runner/entrypoint.sh) echo "rebuild runner image" ;;
            docker-guard/*) echo "rebuild docker-guard" ;;
            traefik/*) echo "docker compose up -d traefik" ;;
            loki/*) echo "docker compose up -d loki promtail" ;;
            grafana/*) echo "docker compose up -d grafana" ;;
            proxmox/*) echo "operator VM work (proxmox/)" ;;
            autodeploy/*) echo "re-run the autodeploy installer (deployer changed)" ;;
            docker-compose.yml) echo "review docker-compose.yml: only docker-socket-proxy, gc-sweeper and dashboard are re-upped" ;;
        esac
    done | sort -u | jq -Rsc 'split("\n") | map(select(length > 0))'
}
