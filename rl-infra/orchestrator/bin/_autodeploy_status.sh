#!/usr/bin/env bash
# `autodeploy` field of bin/status (autodeploy design §3.4). Sourced.
# Prints one JSON object, or `null` when the autodeploy was never installed
# and never ran. Malformed files degrade to nulls — never a non-zero exit, so
# it can never take `rl status` down.

autodeploy::_sha256() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1
    else shasum -a 256 | cut -d' ' -f1; fi
}

# Hash of the deployer as shipped in the deployed tree — the scripts AND the
# systemd units; install.sh records the same hash (same file list, same
# order) for what it installed root-owned, so a mismatch = re-run install.sh.
autodeploy::deployer_files() { # <autodeploy dir>
    local f
    for f in autodeploy.sh lib.sh systemd/rl-infra-autodeploy.service \
        systemd/rl-infra-autodeploy.timer systemd/rl-infra-autodeploy.path; do
        echo "$1/$f"
    done
}
autodeploy::deployer_sha256() { # <dir holding autodeploy.sh, lib.sh, systemd/>
    local f
    autodeploy::deployer_files "$1" | while IFS= read -r f; do cat "$f" 2>/dev/null; done | autodeploy::_sha256
}

autodeploy::status_json() {
    local root="${RL_INFRA_ROOT:-/srv/rl-infra}"
    local dir="${RL_STATE_DIR:-$root/state}/autodeploy"
    local st='{}' inst='null' paused=false cur=""
    if [[ ! -f "$dir/status.json" && ! -f "$dir/installed.json" ]]; then
        echo null; return 0
    fi
    [[ -f "$dir/status.json" ]] \
        && st="$(jq -c 'if type == "object" then . else {} end' "$dir/status.json" 2>/dev/null)"
    [[ -n "$st" ]] || st='{}'
    [[ -f "$dir/installed.json" ]] \
        && inst="$(jq -c 'if type == "object" then . else null end' "$dir/installed.json" 2>/dev/null)"
    [[ -n "$inst" ]] || inst=null
    [[ -e "$dir/paused" ]] && paused=true
    [[ -f "$root/autodeploy/autodeploy.sh" ]] && cur="$(autodeploy::deployer_sha256 "$root/autodeploy")"
    jq -nc --argjson s "$st" --argjson i "$inst" --argjson p "$paused" --arg cur "$cur" '
        {enabled: ($i != null and ($p | not)), installed: ($i != null), paused: $p,
         state: ($s.state // null), held_reason: ($s.held_reason // null),
         state_since: ($s.state_since // null),
         last_check_at: ($s.updated_at // null),
         last_attempt_at: ($s.last_attempt_at // null),
         last_success_at: ($s.last_success_at // null),
         deployed_sha: ($s.deployed_sha // null), target_sha: ($s.target_sha // null),
         behind: ($s.behind // false), behind_since: ($s.behind_since // null),
         last_failed_sha: ($s.last_failed_sha // null),
         last_failure: ($s.last_failure // null),
         last_error: ($s.last_error // null),
         failure_open: ($s.failure_open // false),
         manual_followups: ($s.manual_followups // []),
         deployer_outdated: (if $i == null or $cur == "" or ($i.deployer_sha256 // "") == "" then null
                             else ($i.deployer_sha256 != $cur) end)}' 2>/dev/null || echo null
}
