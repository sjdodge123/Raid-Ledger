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
[[ "$1 $2" == "compose -f" && -e "$AD_TEST_TMP/compose-bad" ]] && exit 1
exit 0
EOF
cat > "$SHIMS/flock" <<'EOF'
#!/usr/bin/env bash
[[ -e "$AD_TEST_TMP/flock-busy" ]] && exit 1
exit 0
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
[[ "$*" == "bash /srv/rl-infra/deploy-apply.sh" ]] && printf 'docker-socket-proxy up (unix socket ready)\ngc-sweeper rebuilt + restarted\ndashboard rebuilt + restarted\n'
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
        "$TMP/flock-busy" "$TMP/dashboard-down" "$TMP/compose-bad"
    mkdir -p "$TMP/srv/state/tasks" "$TMP/proc"
    git -C "$W" archive --format=tar "$1" rl-infra | tar -x -C "$TMP" && cp -R "$TMP/rl-infra/." "$TMP/srv/" && rm -rf "$TMP/rl-infra"
    echo "$1" > "$TMP/srv/.deployed_sha"
    printf 'KEY_A=%s\n' "$SECRET" > "$TMP/srv/.env"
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

# 6. another deploy holds the lock.
reset_vm "$C1"; publish "$C3"; touch "$TMP/flock-busy"
check "lock busy: exit 0" "$(run_cycle)" "0"
check "lock busy: no status, nothing applied" "$(st .state)$(applied)" ""

# 7. required .env key missing → held, by name; the value never printed.
reset_vm "$C1"; publish "$C3"; printf 'OTHER=%s\n' "$SECRET" > "$TMP/srv/.env"
run_cycle >/dev/null
check "env key missing: held by name" "$(st .held_reason)" "env_missing:KEY_A"
check "env key missing: nothing applied" "$(applied)" ""
leaks="$(cat "$TMP/out.log" "$TMP/srv/state/autodeploy/status.json" "$TMP/srv/state/audit.log" 2>/dev/null | grep -c "$SECRET")"
check "env values never reach output, status or audit" "$leaks" "0"
printf 'KEY_A=\n' > "$TMP/srv/.env"; run_cycle >/dev/null
check "empty value counts as missing" "$(st .held_reason)" "env_missing:KEY_A"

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

# 10. delete-list path guard.
# shellcheck source=../../rl-infra/autodeploy/lib.sh
( source "$REPO_ROOT/rl-infra/autodeploy/lib.sh"
  for p in rl-infra/foo/bar.sh rl-infra/state/claims.json rl-infra/.env rl-infra/../etc/passwd \
           rl-infra/runners/slot-1/x rl-infra/a/./b /etc/passwd rl-infra/settings/bundle.enc; do
      if ad::safe_rel "$p"; then printf '%s=ok ' "$p"; else printf '%s=refused ' "$p"; fi
  done ) > "$TMP/guard.out"
check "delete guard" "$(cat "$TMP/guard.out")" \
    "rl-infra/foo/bar.sh=ok rl-infra/state/claims.json=refused rl-infra/.env=refused rl-infra/../etc/passwd=refused rl-infra/runners/slot-1/x=refused rl-infra/a/./b=refused /etc/passwd=refused rl-infra/settings/bundle.enc=refused "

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
check "deploy.sh: VM-side steps run from deploy-apply.sh" "$(sed -n 1p "$TMP/ssh.log")" "bash /srv/rl-infra/deploy-apply.sh"
check "deploy.sh: stamps sha + source" "$(sed -n 2p "$TMP/ssh.log")" \
    "echo '$LSHA' > /srv/rl-infra/.deployed_sha && echo 'laptop:main' > /srv/rl-infra/.deployed_source"
git -C "$L" checkout -q -b feat-x; echo x >> "$L/rl-infra/deploy-apply.sh"; rm -f "$TMP/ssh.log"
bash "$L/rl-infra/deploy.sh" > "$TMP/d.out" 2> "$TMP/d.err"; rc=$?
check "deploy.sh: branch + dirty still deploys (warn, never refuse)" "$rc" "0"
check "deploy.sh: warns on a non-main branch" "$(grep -c "WARN: deploying from branch 'feat-x'" "$TMP/d.err")" "1"
check "deploy.sh: warns on a dirty rl-infra/" "$(grep -c 'WARN: rl-infra/ has uncommitted changes' "$TMP/d.err")" "1"
check "deploy.sh: source marks branch + dirty" "$(sed -n 2p "$TMP/ssh.log" | grep -o "'laptop:[^']*'")" "'laptop:feat-x+dirty'"

echo "--- $CURRENT_TEST_FILE: $PASS pass, $FAIL fail ---"
if (( FAIL > 0 )); then printf '  - %s\n' "${FAILED[@]}"; exit 1; fi
