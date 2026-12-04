#!/usr/bin/env bash
# shellcheck disable=SC2016  # grep patterns below match literal $VARS in source
# rl-infra autodeploy part 2 — (a) task-start's shared deploy-lock wait
# (_deploy_lock.sh): no lock file, wait while held, bounded timeout, holder
# killed (stale) → proceeds; (b) the `autodeploy` field of bin/status
# (_autodeploy_status.sh): shape, null/malformed handling, paused, deployer
# drift; (c) lib.sh write_status keeps state_since / last_failure.
# The flock cases need util-linux flock (CI); they SKIP on macOS.
set -uo pipefail

CURRENT_TEST_FILE="rl-infra-deploy-lock-status.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
BIN="$REPO_ROOT/rl-infra/orchestrator/bin"

PASS=0; FAIL=0
check() {
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}
TMP="$(mktemp -d "${TMPDIR:-/tmp}/rl-ad-lock.XXXXXX")"
HOLDER=""
trap '[[ -n "$HOLDER" ]] && kill -9 "$HOLDER" 2>/dev/null; rm -rf "$TMP"' EXIT

# ---- (a) deploy lock ----------------------------------------------------------
export RL_DEPLOY_LOCK_FILE="$TMP/infra-deploy.lock"
# shellcheck disable=SC1091
source "$BIN/_deploy_lock.sh"
deploy_lock::run touch "$TMP/m0"
check "no lock file: runs" "$([[ -f "$TMP/m0" ]] && echo ran)" ran
check "no lock file: outcome skipped" "$DEPLOY_LOCK_OUTCOME" skipped

hold() { # <seconds> — exclusive holder in ONE process (exec sleep keeps the fd)
    bash -c 'exec 9>"$1"; flock -x 9; exec sleep "$2"' _ "$RL_DEPLOY_LOCK_FILE" "$1" &
    HOLDER=$!
    local i=0
    while flock -n -s "$RL_DEPLOY_LOCK_FILE" true 2>/dev/null && (( i < 40 )); do sleep 0.05; i=$((i+1)); done
}
if command -v flock >/dev/null 2>&1; then
    : > "$RL_DEPLOY_LOCK_FILE"
    deploy_lock::run touch "$TMP/m1"
    check "free lock: acquired" "$DEPLOY_LOCK_OUTCOME" acquired

    hold 2; S=$SECONDS
    DEPLOY_LOCK_WAIT=10 deploy_lock::run touch "$TMP/m2"
    check "held: waited for the deploy" "$(( SECONDS - S >= 1 ))" 1
    check "held: then acquired + ran" "$DEPLOY_LOCK_OUTCOME:$([[ -f "$TMP/m2" ]] && echo ran)" acquired:ran
    wait "$HOLDER" 2>/dev/null; HOLDER=""

    hold 30; S=$SECONDS
    DEPLOY_LOCK_WAIT=1 deploy_lock::run sh -c 'exit 3' 2>"$TMP/warn"; RC=$?
    check "hung deploy: bounded wait" "$(( SECONDS - S <= 5 ))" 1
    check "hung deploy: outcome timeout" "$DEPLOY_LOCK_OUTCOME" timeout
    check "hung deploy: cmd still ran, rc kept" "$RC" 3
    check "hung deploy: warns" "$(grep -c 'still holds' "$TMP/warn")" 1
    kill -9 "$HOLDER" 2>/dev/null; wait "$HOLDER" 2>/dev/null; HOLDER=""

    hold 30; ( sleep 1; kill -9 "$HOLDER" ) & S=$SECONDS
    DEPLOY_LOCK_WAIT=20 deploy_lock::run touch "$TMP/m3"
    check "deploy died: lock released, proceeds promptly" "$(( SECONDS - S <= 5 )):$DEPLOY_LOCK_OUTCOME" 1:acquired
    HOLDER=""
else
    echo "SKIP [$CURRENT_TEST_FILE] flock(1) not installed — lock wait cases run in CI"
fi
TS="$BIN/task-start"
# Codex P1 / review M2: the dispatch ack never waits on the lock (MCP ssh
# timeout 60 s); the detached supervisor waits before admission + run.
check "task-start: the supervisor sources _deploy_lock.sh" "$(grep -c '^source "\$BIN/_deploy_lock.sh"$' "$TS")" 1
check "task-start: the supervisor waits on the lock" "$(grep -c '^deploy_lock::run true 2>>"\$LOG_PATH"$' "$TS")" 1
check "task-start: the ack stamps the json without the lock" "$(grep -c '^echo "\$INITIAL_JSON" > "\$JSON_PATH"$' "$TS")" 1
# Review N2: a task cancelled during the wait (no pid yet) never runs — light
# tasks skip the admission gate's own terminal re-check.
check "task-start: the terminal re-check directly follows the lock wait" \
    "$(awk '/^deploy_lock::run true/{l=NR} /^if admission::json_status_terminal "\$JSON_PATH"; then$/ && l && !t{t=NR} /^ADM_KIND=/{a=NR}
            END{print (l && t && a && l < t && t < a) ? "yes" : "no"}' "$TS")" yes
check "task-start: the wait comes before the admission gate" \
    "$(awk '/^deploy_lock::run true/{l=NR} /^ADM_KIND=/{a=NR} END{print (l && a && l < a) ? "before" : "after"}' "$TS")" before
check "default lock wait outlasts the unit's TimeoutStartSec (20 min)" \
    "$(env -u RL_DEPLOY_LOCK_WAIT_SECONDS bash -c 'source "$1"; echo "$DEPLOY_LOCK_WAIT"' _ "$BIN/_deploy_lock.sh")" 1500
check "default lock file is outside the runner-mounted state/locks" \
    "$(env -u RL_DEPLOY_LOCK_FILE RL_STATE_DIR=/s bash -c 'source "$1"; echo "$DEPLOY_LOCK_FILE"' _ "$BIN/_deploy_lock.sh")" /s/deploy-lock/infra-deploy.lock

# ---- (b) rl status `autodeploy` -----------------------------------------------
export RL_INFRA_ROOT="$TMP/root" RL_STATE_DIR="$TMP/root/state"
AD="$RL_STATE_DIR/autodeploy"; mkdir -p "$AD" "$RL_INFRA_ROOT/autodeploy"
cp "$REPO_ROOT/rl-infra/autodeploy/autodeploy.sh" "$REPO_ROOT/rl-infra/autodeploy/lib.sh" "$RL_INFRA_ROOT/autodeploy/"
# shellcheck disable=SC1091
source "$BIN/_autodeploy_status.sh"
check "never installed: null" "$(autodeploy::status_json)" null

jq -n --arg h "$(autodeploy::deployer_sha256 "$RL_INFRA_ROOT/autodeploy")" '{deployer_sha256: $h}' > "$AD/installed.json"
OUT="$(autodeploy::status_json)"
check "installed, no run yet" "$(jq -c '[.enabled, .installed, .state, .deployer_outdated]' <<<"$OUT")" '[true,true,null,false]'
check "shape: keys" "$(jq -c 'keys' <<<"$OUT")" \
    '["behind","behind_since","deployed_sha","deployer_outdated","enabled","failure_open","held_reason","installed","last_attempt_at","last_check_at","last_error","last_failed_sha","last_failure","last_success_at","manual_followups","paused","state","state_since","target_sha"]'

cat > "$AD/status.json" <<'J'
{"state":"rolled_back","held_reason":"deploy_failed","target_sha":"bbb","deployed_sha":"aaa","behind":true,
 "last_attempt_at":"2026-12-04T01:00:00Z","last_success_at":"2026-12-03T01:00:00Z","last_failed_sha":"bbb",
 "manual_followups":["runner image rebuild"],"updated_at":"2026-12-04T01:01:00Z",
 "last_failure":{"at":"2026-12-04T01:01:00Z","state":"rolled_back","reason":"deploy_failed","sha":"bbb"}}
J
OUT="$(autodeploy::status_json)"
check "rolled back: last check / deployed / failure" \
    "$(jq -c '[.last_check_at, .deployed_sha, .last_failed_sha, .last_failure.state, .last_failure.sha, .manual_followups[0]]' <<<"$OUT")" \
    '["2026-12-04T01:01:00Z","aaa","bbb","rolled_back","bbb","runner image rebuild"]'
touch "$AD/paused"
check "paused: disabled" "$(autodeploy::status_json | jq -c '[.enabled, .paused]')" '[false,true]'
rm -f "$AD/paused"
echo "# changed on main" >> "$RL_INFRA_ROOT/autodeploy/lib.sh"
check "deployer changed on main: outdated" "$(autodeploy::status_json | jq .deployer_outdated)" true
# Codex P2 / review n4: a unit-only change also marks the deployer outdated.
mkdir -p "$RL_INFRA_ROOT/autodeploy/systemd"
jq -n --arg h "$(autodeploy::deployer_sha256 "$RL_INFRA_ROOT/autodeploy")" '{deployer_sha256: $h}' > "$AD/installed.json"
echo "[Timer]" > "$RL_INFRA_ROOT/autodeploy/systemd/rl-infra-autodeploy.timer"
check "unit changed on main: outdated" "$(autodeploy::status_json | jq .deployer_outdated)" true
echo '{not json' > "$AD/status.json"
OUT="$(autodeploy::status_json)"; RC=$?
check "malformed status.json: exit 0, state null" "$RC:$(jq -c '[.state, .installed]' <<<"$OUT")" '0:[null,true]'
check "bin/status sources the helper" "$(grep -c '_autodeploy_status.sh"$' "$BIN/status")" 1
check "bin/status emits autodeploy" "$(grep -c 'autodeploy: \$autodeploy' "$BIN/status")" 1

# ---- (c) lib.sh write_status bookkeeping ---------------------------------------
rm -f "$AD/status.json"
# shellcheck disable=SC1091
source "$REPO_ROOT/rl-infra/autodeploy/lib.sh"
AD_TARGET=bbb; AD_DEPLOYED=aaa
ad::write_status held busy:task:x 0; S1="$(jq -r .state_since "$AD_STATUS")"
sleep 1; ad::write_status held busy:task:x 0
check "same hold: state_since kept" "$(jq -r .state_since "$AD_STATUS")" "$S1"
check "behind: behind_since set" "$(jq -r '.behind_since != null' "$AD_STATUS")" true
echo bbb >> "$AD_FAILED"; ad::write_status rolled_back deploy_failed 1
check "failure recorded" "$(jq -c '[.last_failure.state, .last_failure.sha, .last_failure.reason]' "$AD_STATUS")" '["rolled_back","bbb","deploy_failed"]'
ad::write_status error fetch_failed 0
check "error tick: last_failure + failure_open kept, error recorded apart (N1)" \
    "$(jq -c '[.last_failure.state, .failure_open, .last_error.reason]' "$AD_STATUS")" '["rolled_back",true,"fetch_failed"]'
AD_DEPLOYED=bbb; ad::write_status up_to_date "" 0
check "later success keeps last_failure" "$(jq -r .last_failure.state "$AD_STATUS")" rolled_back
check "up to date: behind_since cleared" "$(jq -r .behind_since "$AD_STATUS")" null

echo "rl-infra-deploy-lock-status: $PASS pass, $FAIL fail"
[[ $FAIL -eq 0 ]]
