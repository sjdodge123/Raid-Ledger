#!/usr/bin/env bash
# rl-infra autodeploy (design option A, part 1) — one cycle of
# rl-infra/autodeploy/autodeploy.sh against a temp /srv/rl-infra, a local bare
# "origin" and PATH shims for docker / flock / rsync. Plus deploy.sh's manual
# path with stubbed ssh / rsync (its operator-facing output must not change).
#
# Lives in scripts/test/ (not rl-infra/orchestrator/test/) because only
# scripts/test/run-all.sh runs in CI. Portable to macOS bash 3.2.

set -uo pipefail

CURRENT_TEST_FILE="rl-infra-autodeploy.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
AUTODEPLOY="$REPO_ROOT/rl-infra/autodeploy/autodeploy.sh"

PASS=0; FAIL=0; FAILED=()
check() { # check <label> <actual> <expected>
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}

TMP="$(mktemp -d "${TMPDIR:-/tmp}/rl-autodeploy-test.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export GIT_CONFIG_NOSYSTEM=1 HOME="$TMP/home"; mkdir -p "$HOME"
SECRET="s3cret-value-never-printed"

# --- PATH shims ---------------------------------------------------------------
SHIMS="$TMP/shims"; mkdir -p "$SHIMS"
cat > "$SHIMS/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >> "$AD_TEST_TMP/docker.log"
[[ "$1" == exec && -e "$AD_TEST_TMP/dashboard-down" ]] && exit 1
# gc-sweeper probe: missing container → exit 1; a restart loop bumps
# RestartCount on every look; otherwise running with a stable count.
if [[ "$1" == inspect ]]; then
    [[ -e "$AD_TEST_TMP/sweeper-down" ]] && exit 1
    n=0; [[ -e "$AD_TEST_TMP/sweeper-looping" ]] && n="$(( $(cat "$AD_TEST_TMP/sweeper-looping") + 1 ))" && echo "$n" > "$AD_TEST_TMP/sweeper-looping"
    echo "running $n"; exit 0
fi
if [[ "$1 $2" == "compose -f" ]]; then
    [[ -e "$AD_TEST_TMP/compose-bad" ]] && exit 1
    # Real compose resolves `env_file: .env` against --project-directory, and
    # the exported tree never has .env (B1): the project dir must be the live
    # root, which does.
    pd=""; prev=""
    for a in "$@"; do [[ "$prev" == --project-directory ]] && pd="$a"; prev="$a"; done
    [[ -n "$pd" && -f "$pd/.env" ]] || { echo "env file $pd/.env not found" >&2; exit 1; }
fi
exit 0
EOF
# flock -n <fd>: busy when $AD_TEST_TMP/flock-busy-<fd> exists (8 = cycle lock,
# 9 = infra deploy lock).
cat > "$SHIMS/flock" <<'EOF'
#!/usr/bin/env bash
echo "flock $*" >> "$AD_TEST_TMP/flock.log"
[[ -e "$AD_TEST_TMP/flock-busy-${*: -1}" ]] && exit 1
exit 0
EOF
# Network git runs under timeout(1) (M2): log it, then run the command.
cat > "$SHIMS/timeout" <<'EOF'
#!/usr/bin/env bash
echo "timeout $*" >> "$AD_TEST_TMP/timeout.log"
shift; exec "$@"
EOF
# openrsync (macOS) lacks --omit-dir-times; the VM has GNU rsync. Copy content.
cat > "$SHIMS/rsync" <<'EOF'
#!/usr/bin/env bash
src="${@: -2:1}"; dst="${@: -1}"
if [[ "$dst" == *:* ]]; then printf 'sent 1 bytes\ntotal size is 1\nspeedup 1\n'; exit 0; fi
cp -R "${src%/}/." "$dst"
EOF
cat > "$SHIMS/ssh" <<'EOF'
#!/usr/bin/env bash
shift  # the VM target
echo "$*" >> "$AD_TEST_TMP/ssh.log"
[[ -e "$AD_TEST_TMP/ssh-lock-busy" && "$*" == *"flock -E 75 "* ]] && exit 75
[[ "$*" == *"bash /srv/rl-infra/deploy-apply.sh"* ]] && printf 'docker-socket-proxy up (unix socket ready)\ngc-sweeper rebuilt + restarted\ndashboard rebuilt + restarted\n'
exit 0
EOF
chmod +x "$SHIMS"/*
export PATH="$SHIMS:$PATH" AD_TEST_TMP="$TMP"

# --- origin fixture -----------------------------------------------------------
W="$TMP/work"; ORIGIN="$TMP/origin.git"
git init -q --bare "$ORIGIN"
git init -q "$W"; git -C "$W" checkout -q -b main
mkdir -p "$W/rl-infra/orchestrator/bin" "$W/rl-infra/autodeploy"
cat > "$W/rl-infra/deploy-apply.sh" <<'EOF'
#!/usr/bin/env bash
m="$(cat "$RL_INFRA_ROOT/marker.txt")"
echo "$m" >> "$AD_TEST_TMP/apply.log"
[[ ! -e "$AD_TEST_TMP/fail-apply-$m" ]]
EOF
cat > "$W/rl-infra/orchestrator/bin/status" <<'EOF'
#!/usr/bin/env bash
echo '{"ok": true}'
EOF
echo "KEY_A" > "$W/rl-infra/autodeploy/required-env.txt"
echo "services: {}" > "$W/rl-infra/docker-compose.yml"
echo v1 > "$W/rl-infra/marker.txt"
commit() { git -C "$W" add -A && git -C "$W" commit -q -m "$1" && git -C "$W" rev-parse HEAD; }
C1="$(commit c1)"
echo readme > "$W/README.md"; C2="$(commit "c2 outside rl-infra")"
echo v2 > "$W/rl-infra/marker.txt"; echo new > "$W/rl-infra/newfile.txt"; C3="$(commit "c3 changes rl-infra")"
echo 'if then fi' > "$W/rl-infra/orchestrator/bin/broken"; C4="$(commit "c4 broken script")"
publish() { git -C "$W" push -q -f "$ORIGIN" "$1:refs/heads/main" 2>/dev/null; }

# A fresh VM root deployed at <sha>, plus fresh autodeploy state.
reset_vm() { # <deployed sha>
    rm -rf "$TMP/srv" "$TMP/src" "$TMP/proc" "$TMP"/apply.log "$TMP"/docker.log "$TMP"/fail-apply-* \
        "$TMP"/flock-busy-* "$TMP/dashboard-down" "$TMP"/sweeper-* "$TMP/compose-bad" "$TMP"/timeout.log "$TMP"/flock.log
    mkdir -p "$TMP/srv/state/tasks" "$TMP/proc"
    git -C "$W" archive --format=tar "$1" rl-infra | tar -x -C "$TMP" && cp -R "$TMP/rl-infra/." "$TMP/srv/" && rm -rf "$TMP/rl-infra"
    echo "$1" > "$TMP/srv/.deployed_sha"
    printf 'KEY_A=%s\n' "$SECRET" > "$TMP/srv/.env"
    # A warm staging clone (one export already done); section 9e covers cold.
    git init -q "$TMP/src" && : > "$TMP/src/.git/rl-autodeploy-export-warm"
}
run_cycle() {
    RL_INFRA_ROOT="$TMP/srv" RL_AUTODEPLOY_SRC="$TMP/src" RL_AUTODEPLOY_REMOTE="$ORIGIN" \
    RL_PROC_DIR="$TMP/proc" RL_AUTODEPLOY_HEALTH_TRIES=1 RL_AUTODEPLOY_HEALTH_SLEEP=0 \
        bash "$AUTODEPLOY" > "$TMP/out.log" 2>&1
    echo $?
}
st() { jq -r "$1" "$TMP/srv/state/autodeploy/status.json" 2>/dev/null; }
applied() { cat "$TMP/apply.log" 2>/dev/null | tr '\n' ' ' | sed 's/ $//'; }
deployed() { cat "$TMP/srv/.deployed_sha"; }

# 1. main moved, rl-infra/ tree unchanged → restamp only, no apply.
reset_vm "$C1"; publish "$C2"
check "unchanged tree: exit 0" "$(run_cycle)" "0"
check "unchanged tree: state up_to_date" "$(st .state)" "up_to_date"
check "unchanged tree: nothing applied" "$(applied)" ""
check "unchanged tree: .deployed_sha restamped to main" "$(deployed)" "$C2"

# 2. tree changed + idle → applied once, stamped, audited.
reset_vm "$C1"; publish "$C3"
check "changed tree: exit 0" "$(run_cycle)" "0"
check "changed tree: state deployed" "$(st .state)" "deployed"
check "changed tree: deploy-apply ran once on the new tree" "$(applied)" "v2"
check "changed tree: new file synced" "$(cat "$TMP/srv/newfile.txt" 2>/dev/null)" "new"
check "changed tree: .deployed_sha = main" "$(deployed)" "$C3"
check "changed tree: .deployed_source = autodeploy" "$(cat "$TMP/srv/.deployed_source")" "autodeploy"
check "changed tree: audit line written" "$(grep -c '"outcome":"deployed"' "$TMP/srv/state/audit.log")" "1"
check "changed tree: last_success_at set" "$(st '.last_success_at != null')" "true"
check "changed tree: fetch runs under timeout with a low-speed limit" \
    "$(grep -c 'http.lowSpeedLimit=.* fetch ' "$TMP/timeout.log")" "1"
check "changed tree: compose pre-check resolves .env against the live root" \
    "$(grep -c -- "--project-directory $TMP/srv " "$TMP/docker.log")" "1"
check "second tick after deploy: up_to_date" "$(run_cycle; st .state)" "$(printf '0\nup_to_date')"

# 3. idle gate.
reset_vm "$C1"; publish "$C3"
echo '{"status":"running","pid":4242}' > "$TMP/srv/state/tasks/abc123.json"; mkdir -p "$TMP/proc/4242"
check "live task: exit 0" "$(run_cycle)" "0"
check "live task: held busy" "$(st .held_reason)" "busy:task:abc123"
check "live task: nothing applied" "$(applied)" ""
rmdir "$TMP/proc/4242"
echo '{"status":"running","pid":null}' > "$TMP/srv/state/tasks/abc123.json"
run_cycle >/dev/null
check "task still in admission (no pid yet): held" "$(st .held_reason)" "busy:task_pending:abc123"
echo '{"status":"running","pid":4242}' > "$TMP/srv/state/tasks/abc123.json"
echo '{"heavy_running":[{"key":"x"}],"heavy_waiting":[]}' > "$TMP/srv/state/admission.json"
run_cycle >/dev/null
check "dead pid is not busy, but an admission holder is" "$(st .held_reason)" "busy:admission:1"
echo '{"heavy_running":[],"heavy_waiting":[]}' > "$TMP/srv/state/admission.json"
check "idle again: deploys" "$(run_cycle; applied)" "$(printf '0\nv2')"

# 4. failed deploy → rollback, and the failed sha is never retried.
reset_vm "$C1"; publish "$C3"; touch "$TMP/fail-apply-v2"
check "failed apply: exit 1" "$(run_cycle)" "1"
check "failed apply: state rolled_back" "$(st .state)" "rolled_back"
check "failed apply: rollback re-applied the old tree" "$(applied)" "v2 v1"
check "failed apply: rollback restored old content" "$(cat "$TMP/srv/marker.txt")" "v1"
check "failed apply: file the bad sha added is removed" "$([[ -e "$TMP/srv/newfile.txt" ]] && echo present || echo gone)" "gone"
check "failed apply: .deployed_sha stays on the old sha" "$(deployed)" "$C1"
check "failed apply: last_failed_sha recorded" "$(st .last_failed_sha)" "$C3"
rm -f "$TMP/fail-apply-v2"
check "same sha next tick: exit 0" "$(run_cycle)" "0"
check "same sha next tick: held previous_attempt_failed" "$(st .held_reason)" "previous_attempt_failed"
check "same sha next tick: not retried" "$(applied)" "v2 v1"

# 5. health failure also rolls back; a failed rollback pauses the deployer.
reset_vm "$C1"; publish "$C3"; touch "$TMP/dashboard-down"
check "unhealthy after apply: exit 1" "$(run_cycle)" "1"
check "unhealthy after apply + after rollback: failed_rollback_failed" "$(st .state)" "failed_rollback_failed"
check "rollback failure creates the pause switch" "$([[ -e "$TMP/srv/state/autodeploy/paused" ]] && echo paused)" "paused"
publish "$C4"
check "paused: next tick does nothing" "$(run_cycle; st .state; applied)" "$(printf '0\npaused\nv2 v1')"

# 5b. Codex P2: a dead or restart-looping gc-sweeper is a failed deploy too.
reset_vm "$C1"; publish "$C3"; touch "$TMP/sweeper-down"
check "sweeper dead after apply: exit 1" "$(run_cycle)" "1"
check "sweeper dead after apply: rolled back, not stamped" "$(st .state); $(deployed)" "failed_rollback_failed; $C1"
check "sweeper dead after apply: rollback ran" "$(applied)" "v2 v1"
reset_vm "$C1"; publish "$C3"; echo 0 > "$TMP/sweeper-looping"
check "sweeper restart-looping after apply: exit 1" "$(run_cycle)" "1"
check "sweeper restart-looping after apply: not stamped" "$(st .state); $(deployed)" "failed_rollback_failed; $C1"

# 6. locks. Another cycle running → silent exit; a manual deploy holding the
# infra deploy lock → held lock_busy (so the 6 h banner can fire), nothing applied.
reset_vm "$C1"; publish "$C3"; touch "$TMP/flock-busy-8"
check "cycle lock busy: exit 0, no status" "$(run_cycle; st .state)" "0"
reset_vm "$C1"; publish "$C3"; touch "$TMP/flock-busy-9"
check "deploy lock busy: exit 0" "$(run_cycle)" "0"
check "deploy lock busy: held lock_busy, nothing applied" "$(st .held_reason)$(applied)" "lock_busy"
check "deploy lock busy: fetch + export happened before the lock" "$(grep -c 'archive' "$TMP/timeout.log")" "2"
check "deploy lock is outside the runner-mounted state/locks" \
    "$(grep -c "deploy-lock/infra-deploy.lock" "$REPO_ROOT/rl-infra/autodeploy/lib.sh" "$REPO_ROOT/rl-infra/orchestrator/bin/_deploy_lock.sh" | grep -vc ':0$')" "2"
# Review N4: only the trusted dashboard (ro) and gc-sweeper (rw) mount state/
# itself (and so can see deploy-lock/); no runner or other service does.
check "only dashboard + gc-sweeper mount state/ (so its deploy-lock dir)" \
    "$(awk '/^  [A-Za-z0-9_-]+:[[:space:]]*$/ {svc=$1; sub(":", "", svc)}
            /- (\.\/state|\/srv\/rl-infra\/state)(\/deploy-lock[^:]*)?\/?:/ {print svc}' \
        "$REPO_ROOT/rl-infra/docker-compose.yml" | sort -u | paste -sd' ' -)" "dashboard gc-sweeper"
reset_vm "$C1"; publish "$C3"; date > "$TMP/srv/.deploy_in_progress"
run_cycle >/dev/null
check "manual deploy in progress: held" "$(st .held_reason)$(applied)" "manual_deploy_in_progress"

# 7. required .env key missing → held, by name; the value never printed.
reset_vm "$C1"; publish "$C3"; printf 'OTHER=%s\n' "$SECRET" > "$TMP/srv/.env"
run_cycle >/dev/null
check "env key missing: held by name" "$(st .held_reason)" "env_missing:KEY_A"
check "env key missing: nothing applied" "$(applied)" ""
leaks="$(cat "$TMP/out.log" "$TMP/srv/state/autodeploy/status.json" "$TMP/srv/state/audit.log" 2>/dev/null | grep -c "$SECRET")"
check "env values never reach output, status or audit" "$leaks" "0"
printf 'KEY_A=\n' > "$TMP/srv/.env"; run_cycle >/dev/null
check "empty value counts as missing" "$(st .held_reason)" "env_missing:KEY_A"
for v in '""' "''" '  ""  # note' ' ' ' # configure me' '# configure me' $'\t# configure me'; do
    printf 'KEY_A=%s\n' "$v" > "$TMP/srv/.env"; run_cycle >/dev/null
    check "quoted-empty value [$v] counts as missing" "$(st .held_reason)" "env_missing:KEY_A"
done
printf 'export KEY_A="%s"\n' "$SECRET" > "$TMP/srv/.env"; run_cycle >/dev/null
check "quoted non-empty value deploys" "$(st .state)" "deployed"

# 8. pre-check failures: nothing synced, sha marked failed.
reset_vm "$C1"; publish "$C4"
check "bash -n failure: exit 1" "$(run_cycle)" "1"
check "bash -n failure: names the script" "$(st .held_reason)" "precheck_syntax:orchestrator/bin/broken"
check "bash -n failure: nothing synced or applied" "$(cat "$TMP/srv/marker.txt")$(applied)" "v1"
check "bash -n failure: sha remembered" "$(st .last_failed_sha)" "$C4"
reset_vm "$C1"; publish "$C3"; touch "$TMP/compose-bad"
check "compose config failure: exit 1" "$(run_cycle; st .held_reason)" "$(printf '1\nprecheck_compose')"

# 9. operator branch deploy is respected for the hold window, then overridden.
reset_vm "$C1"; publish "$C3"; echo 0123456789abcdef0123456789abcdef01234567 > "$TMP/srv/.deployed_sha"
echo "laptop:feat-x" > "$TMP/srv/.deployed_source"
run_cycle >/dev/null
check "branch deploy: held" "$(st .held_reason)" "manual_branch_deploy:laptop:feat-x"
touch -t 202001010000 "$TMP/srv/.deployed_sha"
check "branch deploy past the hold: deploys main" "$(run_cycle; applied; echo; deployed)" "$(printf '0\nv2\n%s' "$C3")"

# 9b. a dirty laptop deploy of main is held like a branch deploy, even when
# main's rl-infra/ tree equals the deployed sha's tree (no up_to_date bypass).
reset_vm "$C1"; publish "$C2"; echo "laptop:main+dirty" > "$TMP/srv/.deployed_source"
run_cycle >/dev/null
check "dirty main deploy: held, not up_to_date" "$(st .held_reason)" "manual_branch_deploy:laptop:main+dirty"
touch -t 202001010000 "$TMP/srv/.deployed_sha"
check "dirty main deploy past the hold: re-applied (no tree shortcut)" "$(run_cycle; applied)" "$(printf '0\nv1')"

# 9c. renames: the old path is deleted (no rename detection), and rollback
# removes the new path again.
echo v1 > "$W/rl-infra/marker.txt"; rm -f "$W/rl-infra/newfile.txt" "$W/rl-infra/orchestrator/bin/broken"
echo keep > "$W/rl-infra/old-name.conf"; C5="$(commit "c5 base")"
git -C "$W" mv rl-infra/old-name.conf rl-infra/new-name.conf; echo v3 > "$W/rl-infra/marker.txt"; C6="$(commit "c6 rename")"
reset_vm "$C5"; publish "$C6"
check "rename: deploys" "$(run_cycle; st .state)" "$(printf '0\ndeployed')"
check "rename: old path removed, new path present" \
    "$([[ -e "$TMP/srv/old-name.conf" ]] && echo old)$([[ -e "$TMP/srv/new-name.conf" ]] && echo new)" "new"
reset_vm "$C5"; publish "$C6"; touch "$TMP/fail-apply-v3"; run_cycle >/dev/null
check "rename rollback: old path back, new path gone" \
    "$([[ -e "$TMP/srv/old-name.conf" ]] && echo old)$([[ -e "$TMP/srv/new-name.conf" ]] && echo new)" "old"

# 9d. manual follow-ups persist across no-op ticks until the operator deletes
# state/autodeploy/followups; a rollback keeps showing until a good deploy.
mkdir -p "$W/rl-infra/runner"; echo "FROM x" > "$W/rl-infra/runner/Dockerfile"; echo v4 > "$W/rl-infra/marker.txt"; C7="$(commit "c7 runner")"
reset_vm "$C6"; publish "$C7"; run_cycle >/dev/null
check "followups: listed after the deploy" "$(st '.manual_followups | join(",")')" "rebuild runner image"
run_cycle >/dev/null
check "followups: still listed on the next up_to_date tick" "$(st '.state + ":" + (.manual_followups | join(","))')" "up_to_date:rebuild runner image"
rm -f "$TMP/srv/state/autodeploy/followups"; run_cycle >/dev/null
check "followups: cleared once acknowledged" "$(st '.manual_followups | length')" "0"
reset_vm "$C6"; publish "$C7"; touch "$TMP/fail-apply-v4"; run_cycle >/dev/null; rm -f "$TMP/fail-apply-v4"; run_cycle >/dev/null
check "rolled back, next tick: failure still open" "$(st '.state + ":" + (.failure_open | tostring)')" "held:true"
check "rolled-back sha adds no followups" "$(st '.manual_followups | length')" "0"
# Review N1: a transient error tick (GitHub unreachable) keeps the failure open.
mv "$ORIGIN" "$ORIGIN.off"; run_cycle >/dev/null; mv "$ORIGIN.off" "$ORIGIN"
check "rolled back, then a fetch blip: failure still open, error kept apart" \
    "$(st '[.state, .failure_open, .last_failure.state, .last_error.reason] | map(tostring) | join(":")')" \
    "error:true:rolled_back:fetch_failed"
# Review N5: the banner shows a short sha; a 7+ char prefix acks it.
echo "${C7:0:6}" > "$TMP/srv/state/autodeploy/failure-ack"; run_cycle >/dev/null
check "6-char ack prefix: still open" "$(st '.failure_open')" "true"
echo "${C7:0:7}" > "$TMP/srv/state/autodeploy/failure-ack"; run_cycle >/dev/null
check "failure acknowledged by a 7-char sha prefix: closed" "$(st '.failure_open')" "false"

# 9e. review N3: a cold staging clone exports with the first-run budget, then
# ends the tick (held export_warmed); the next tick deploys on the normal one.
reset_vm "$C1"; publish "$C3"; rm -f "$TMP/src/.git/rl-autodeploy-export-warm"
check "cold clone: exports warm up, nothing applied" "$(run_cycle; st .held_reason; applied)" "$(printf '0\nexport_warmed\n')"
check "cold clone: exports use the first-run budget" "$(grep archive "$TMP/timeout.log" | awk '{print $2}' | sort -u)" "480"
rm -f "$TMP/timeout.log"
check "warm clone: next tick deploys on the normal budget" \
    "$(run_cycle; st .state; grep archive "$TMP/timeout.log" | awk '{print $2}' | sort -u)" "$(printf '0\ndeployed\n120')"

# 10. delete-list path guard.
# shellcheck source=../../rl-infra/autodeploy/lib.sh
( source "$REPO_ROOT/rl-infra/autodeploy/lib.sh"
  for p in rl-infra/foo/bar.sh rl-infra/state/claims.json rl-infra/.env rl-infra/../etc/passwd \
           rl-infra/runners/slot-1/x rl-infra/a/./b /etc/passwd rl-infra/settings/bundle.enc rl-infra/.deploy_in_progress; do
      if ad::safe_rel "$p"; then printf '%s=ok ' "$p"; else printf '%s=refused ' "$p"; fi
  done ) > "$TMP/guard.out"
check "delete guard" "$(cat "$TMP/guard.out")" \
    "rl-infra/foo/bar.sh=ok rl-infra/state/claims.json=refused rl-infra/.env=refused rl-infra/../etc/passwd=refused rl-infra/runners/slot-1/x=refused rl-infra/a/./b=refused /etc/passwd=refused rl-infra/settings/bundle.enc=refused rl-infra/.deploy_in_progress=refused "

# 11. deploy.sh manual path: same operator output, apply via deploy-apply.sh.
L="$TMP/laptop"; mkdir -p "$L/rl-infra"
cp "$REPO_ROOT/rl-infra/deploy.sh" "$REPO_ROOT/rl-infra/deploy-apply.sh" "$L/rl-infra/"
git init -q "$L"; git -C "$L" checkout -q -b main; git -C "$L" add -A; git -C "$L" commit -q -m l
LSHA="$(git -C "$L" rev-parse HEAD)"
rm -f "$TMP/ssh.log"
bash "$L/rl-infra/deploy.sh" > "$TMP/d.out" 2> "$TMP/d.err"; rc=$?
EXPECTED="==> rsync rl-infra/ → rl@192.168.0.132:/srv/rl-infra/ (content-only, no perms/owner)
sent 1 bytes
total size is 1
speedup 1
==> VM-side: exec bits, canonical perms, gc-sweeper + dashboard rebuild
docker-socket-proxy up (unix socket ready)
gc-sweeper rebuilt + restarted
dashboard rebuilt + restarted
==> deployed_sha: $LSHA
==> done"
check "deploy.sh: exit 0" "$rc" "0"
check "deploy.sh: operator output unchanged" "$(cat "$TMP/d.out")" "$EXPECTED"
check "deploy.sh: clean main prints no WARN" "$(cat "$TMP/d.err")" ""
check "deploy.sh: first marks a manual deploy in progress, under the deploy lock" \
    "$(sed -n 1p "$TMP/ssh.log")" \
    "mkdir -p /srv/rl-infra/state/deploy-lock && flock -E 75 -w 1300 /srv/rl-infra/state/deploy-lock/infra-deploy.lock sh -c 'date -u > /srv/rl-infra/.deploy_in_progress'"
check "deploy.sh: applies under the deploy lock, then stamps + clears the marker" \
    "$(sed -n 2p "$TMP/ssh.log")" \
    "flock -E 75 -w 1300 /srv/rl-infra/state/deploy-lock/infra-deploy.lock bash /srv/rl-infra/deploy-apply.sh && echo '$LSHA' > /srv/rl-infra/.deployed_sha && echo 'laptop:main' > /srv/rl-infra/.deployed_source && rm -f /srv/rl-infra/.deploy_in_progress"
git -C "$L" checkout -q -b feat-x; echo x >> "$L/rl-infra/deploy-apply.sh"; rm -f "$TMP/ssh.log"
bash "$L/rl-infra/deploy.sh" > "$TMP/d.out" 2> "$TMP/d.err"; rc=$?
check "deploy.sh: branch + dirty still deploys (warn, never refuse)" "$rc" "0"
check "deploy.sh: warns on a non-main branch" "$(grep -c "WARN: deploying from branch 'feat-x'" "$TMP/d.err")" "1"
check "deploy.sh: warns on a dirty rl-infra/" "$(grep -c 'WARN: rl-infra/ has uncommitted changes' "$TMP/d.err")" "1"
check "deploy.sh: source marks branch + dirty" "$(sed -n 2p "$TMP/ssh.log" | grep -o "'laptop:[^']*'")" "'laptop:feat-x+dirty'"
# Review N6: a lock wait that times out is reported, never a silent abort.
touch "$TMP/ssh-lock-busy"; bash "$L/rl-infra/deploy.sh" > "$TMP/d.out" 2> "$TMP/d.err"; rc=$?; rm -f "$TMP/ssh-lock-busy"
check "deploy.sh: busy deploy lock fails loudly, nothing synced" \
    "$rc:$(grep -c 'infra deploy lock stayed busy for 1300s' "$TMP/d.err"):$(grep -c 'rsync' "$TMP/d.out")" "1:1:0"

echo "--- $CURRENT_TEST_FILE: $PASS pass, $FAIL fail ---"
if (( FAIL > 0 )); then printf '  - %s\n' "${FAILED[@]}"; exit 1; fi
