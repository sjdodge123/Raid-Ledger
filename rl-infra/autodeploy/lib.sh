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
# Infra deploy lock. NOT state/locks: that dir is bind-mounted rw into every
# runner (untrusted branch code). state/deploy-lock is 0755 rl and no RUNNER
# mounts it; rl-agent (task-start) only opens it read-only (review M1). The
# dashboard (state/ ro) and gc-sweeper (state/ rw) see all of state/, so they
# could open it too — both run trusted main code, so M1 stays closed (review N4).
AD_LOCK="${RL_DEPLOY_LOCK_FILE:-$AD_STATE/deploy-lock/infra-deploy.lock}"
# Serialises autodeploy cycles with each other (fetch/export run under it,
# outside the infra deploy lock — review M2).
AD_CYCLE_LOCK="$AD_DIR/cycle.lock"
# Outstanding operator follow-ups, one per line; the operator deletes the file
# (or a line) once done (review M3).
AD_FOLLOWUPS_FILE="$AD_DIR/followups"
# `echo <sha> > failure-ack` closes the open-failure banner for that sha.
AD_FAILURE_ACK="$AD_DIR/failure-ack"
# deploy.sh writes this under the deploy lock before its rsync and removes it
# after its stamp: an in-flight manual deploy is never overwritten.
AD_MANUAL_MARK="$AD_ROOT/.deploy_in_progress"
# Network git (fetch + lazy blob fetches by archive) is bounded.
AD_NET_TIMEOUT="${RL_AUTODEPLOY_NET_TIMEOUT_SECONDS:-120}"
# The partial clone fetches each missing blob lazily during `git archive`, so
# the first export of a fresh clone fetches every rl-infra/ blob one by one
# (review N3). Until one export has succeeded (marker in the clone's .git, so
# a re-created clone is cold again) exports get this longer budget, and that
# cycle ends after warming (held export_warmed) so fetch + 2 cold exports +
# apply never outrun the unit's TimeoutStartSec=20min.
AD_EXPORT_TIMEOUT="${RL_AUTODEPLOY_EXPORT_TIMEOUT_SECONDS:-$AD_NET_TIMEOUT}"
AD_FIRST_EXPORT_TIMEOUT="${RL_AUTODEPLOY_FIRST_EXPORT_TIMEOUT_SECONDS:-480}"
AD_EXPORT_WARM="$AD_SRC/.git/rl-autodeploy-export-warm"
AD_PROC="${RL_PROC_DIR:-/proc}"
AD_RSYNC="${RL_AUTODEPLOY_RSYNC:-rsync}"
# A running task with no pid yet is parked in admission (≤ 5400 s); treat it
# as live for this long after its json was last written.
AD_PENDING_MAX_MIN="${RL_AUTODEPLOY_PENDING_MAX_MINUTES:-120}"
AD_BRANCH_HOLD_HOURS="${RL_AUTODEPLOY_BRANCH_HOLD_HOURS:-24}"
AD_HEALTH_TRIES="${RL_AUTODEPLOY_HEALTH_TRIES:-15}"
AD_HEALTH_SLEEP="${RL_AUTODEPLOY_HEALTH_SLEEP:-2}"
# Top-level entries of /srv/rl-infra that git never owns: never deleted.
AD_PROTECTED_TOP="state settings runners run .env .deployed_sha .deployed_source .deploy_in_progress"

# Globals the cycle fills in; ad::write_status reads them.
AD_TARGET=""
AD_DEPLOYED=""

ad::now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
ad::log() { echo "autodeploy: $*" >&2; }
ad::git() { git -C "$AD_SRC" "$@"; }
# timeout(1) when present (the VM has coreutils); plain run otherwise.
ad::timeout() { # <seconds> <cmd...>
    if command -v timeout >/dev/null 2>&1; then timeout "$@"; else shift; "$@"; fi
}
# Network git: bounded overall and aborted when the transfer stalls.
ad::net_git() { ad::net_git_within "$AD_NET_TIMEOUT" "$@"; }
ad::net_git_within() { # <seconds> <git args...>
    local secs="$1"; shift
    ad::timeout "$secs" git -C "$AD_SRC" \
        -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 "$@"
}
# 0 once an export from this clone has succeeded (review N3).
ad::export_warm() { [[ -e "$AD_EXPORT_WARM" ]]; }
# Outstanding follow-ups as a JSON array.
ad::followups_json() {
    { cat "$AD_FOLLOWUPS_FILE" 2>/dev/null || true; } | jq -Rsc 'split("\n") | map(select(length > 0))'
}
# Add <json array> to the outstanding follow-ups (union, sorted).
ad::followups_add() {
    local tmp="$AD_FOLLOWUPS_FILE.tmp.$$"
    { cat "$AD_FOLLOWUPS_FILE" 2>/dev/null; jq -r '.[]' <<<"$1"; } | sed '/^$/d' | sort -u > "$tmp" \
        && { if [[ -s "$tmp" ]]; then mv -f "$tmp" "$AD_FOLLOWUPS_FILE"; else rm -f "$tmp"; fi; }
}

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
        --arg lf "$(tail -n 1 "$AD_FAILED" 2>/dev/null)" --argjson fu "$(ad::followups_json)" \
        --arg ack "$(tr -d '[:space:]' 2>/dev/null < "$AD_FAILURE_ACK")" \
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
        # Real failures only: a transient error tick (fetch/export blip) goes
        # to last_error and never closes an open failure (review N1).
        | .last_failure = (if ($s | IN("failed", "rolled_back", "failed_rollback_failed"))
                           then {at: $now, state: $s, reason: .held_reason, sha: .last_failed_sha}
                           else ($prev.last_failure // null) end)
        | .last_error = (if $s == "error" then {at: $now, reason: .held_reason}
                         else ($prev.last_error // null) end)
        # Open until a later good deploy or an ack naming the sha — the full
        # sha or a prefix of 7+ chars, as the banner shows it (review M3, N5).
        | .failure_open = (.last_failure != null
                           and (.last_failure.state | IN("failed", "rolled_back", "failed_rollback_failed"))
                           and (.last_success_at == null or .last_success_at < .last_failure.at)
                           and (($ack | length) < 7
                                or ((.last_failure.sha // "") | startswith($ack) | not)))' > "$tmp" 2>/dev/null || { rm -f "$tmp"; return 0; }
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
    local err
    if ! err="$(ad::net_git fetch --quiet --filter=blob:none origin \
        "+refs/heads/$AD_BRANCH:refs/remotes/origin/$AD_BRANCH" 2>&1 >/dev/null)"; then
        # Anonymous fetch: stderr carries no secret (review n6).
        ad::log "fetch failed: $(tail -n 1 <<<"$err")"
        return 1
    fi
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

# Export <sha>'s rl-infra/ into <dest>/rl-infra. The partial clone fetches
# blobs lazily here, so it is network I/O: bounded, and run before the infra
# deploy lock is taken.
ad::export_tree() { # <sha> <dest>
    local secs="$AD_EXPORT_TIMEOUT"
    ad::export_warm || secs="$AD_FIRST_EXPORT_TIMEOUT"
    mkdir -p "$2" && ad::net_git_within "$secs" archive --format=tar "$1" rl-infra | tar -x -C "$2"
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

# The project directory is the LIVE root: `env_file: .env` resolves against
# it, and the exported tree never has .env (review B1). `config -q` stats no
# build context or bind source, so the live root does not mask tree errors.
ad::compose_check() { # <tree>
    docker compose -f "$1/docker-compose.yml" --project-directory "$AD_ROOT" \
        --env-file "$AD_ROOT/.env" config -q >/dev/null 2>&1
}

# 0 when <key> has a non-empty value in .env (last definition wins; quotes,
# surrounding blanks and a trailing comment do not count, and neither does a
# comment-only value like `KEY= # configure me` — Codex P2). The value stays
# in a local — never printed.
ad::env_has_value() { # <key>
    local line val
    line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$AD_ROOT/.env" 2>/dev/null | tail -n 1)"
    [[ -n "$line" ]] || return 1
    val="${line#*=}"
    val="${val#"${val%%[![:space:]]*}"}"          # leading blanks
    case "$val" in
        \"*) val="${val#\"}"; val="${val%%\"*}" ;;   # "…" → inside
        \'*) val="${val#\'}"; val="${val%%\'*}" ;;   # '…' → inside
        \#*) val="" ;;                               # comment only → empty
        *) val="${val%%[[:space:]]#*}" ;;           # unquoted: drop " # comment"
    esac
    val="${val//[[:space:]]/}"
    [[ -n "$val" ]] || return 1
    return 0
}

# Names (never values) of keys required-env.txt lists that .env lacks.
ad::missing_env_keys() { # <tree>
    local req="$1/autodeploy/required-env.txt" key
    [[ -f "$req" ]] || return 0
    while IFS= read -r key || [[ -n "$key" ]]; do
        key="${key%%#*}"; key="$(printf '%s' "$key" | tr -d '[:space:]')"
        [[ -n "$key" ]] || continue
        [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "$key"; continue; }
        ad::env_has_value "$key" || echo "$key"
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
    local ex=() top
    for top in $AD_PROTECTED_TOP; do ex+=("--exclude=/$top"); done
    "$AD_RSYNC" -rlt --no-perms --no-owner --no-group --omit-dir-times \
        --exclude='.git' "${ex[@]}" "$1/" "$AD_ROOT/" >/dev/null || return 1
    ad::has_commit "$2" || return 0
    while IFS= read -r p; do
        [[ -n "$p" ]] || continue
        if ad::safe_rel "$p"; then rm -f "$AD_ROOT/${p#rl-infra/}"
        else ad::log "refusing to delete unsafe path: $p"; fi
    # --no-renames: a rename is a delete + add, so the old path goes too.
    done < <(ad::git diff --no-renames --name-only --diff-filter=D "$2" "$3" -- rl-infra/)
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

# "<status> <restart count>" of the gc-sweeper container; fails when absent.
ad::sweeper_state() {
    docker inspect -f '{{.State.Status}} {{.RestartCount}}' rl-gc-sweeper 2>/dev/null
}

# 0 when the gc-sweeper is running and has not restarted since <baseline>
# (its "<status> <count>" sampled at the start of the health check), so a
# dead or restart-looping sweeper fails the deploy (Codex P2).
ad::sweeper_healthy() { # <baseline state>
    local now
    now="$(ad::sweeper_state)" || return 1
    [[ "$now" == "running "* && "${now#* }" == "${1#* }" ]]
}

ad::health() {
    local i base
    base="$(ad::sweeper_state)"
    for ((i = 1; i <= AD_HEALTH_TRIES; i++)); do
        if bash "$AD_ROOT/orchestrator/bin/status" 2>/dev/null | jq -e '.ok == true' >/dev/null 2>&1 \
            && ad::dashboard_healthy && ad::sweeper_healthy "$base"; then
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
    ad::git diff --no-renames --name-only "$1" "$2" -- rl-infra/ 2>/dev/null | sed 's#^rl-infra/##' | while IFS= read -r p; do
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
