#!/usr/bin/env bash
# ROK-2400 — rl-infra/guest/apply-resilience.sh against a fake root (--root):
# dry run writes nothing; apply writes every file; a second run is a no-op;
# the eth0 step is deferred while fleet tasks run (exit 3) unless --force;
# docker / containerd are never restarted.
set -uo pipefail

CURRENT_TEST_FILE="rl-infra-apply-resilience.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
APPLY="$REPO_ROOT/rl-infra/guest/apply-resilience.sh"

PASS=0; FAIL=0; FAILED=()
check() { # check <label> <actual> <expected>
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ROOT="$TMP/root"; TASKS="$TMP/tasks"; mkdir -p "$ROOT/etc/sysstat" "$TASKS"
printf 'HISTORY=7\nCOMPRESSAFTER=10\n' > "$ROOT/etc/sysstat/sysstat"
NETPLAN="$ROOT/etc/netplan/90-rl-eth0-resilience.yaml"
run() { RL_TASKS_DIR="$TASKS" RL_ADMISSION_FILE="$TMP/admission.json" bash "$APPLY" --root "$ROOT" "$@"; }
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
nfiles() { find "$ROOT" -type f ! -path '*/etc/sysstat/*' | wc -l | tr -d ' '; }

# 1. dry run on a bare root: reports changes, writes nothing
OUT="$(run --dry-run)"; RC=$?
check "dry run: exit 0" "$RC" "0"
check "dry run: writes nothing" "$(nfiles)" "0"
check "dry run: lists the netplan override" "$(grep -c 'would write: /etc/netplan/90-rl-eth0-resilience.yaml' <<<"$OUT")" "1"
check "dry run: plans the package install" "$(grep -c 'would run: env NEEDRESTART_SUSPEND=1' <<<"$OUT")" "1"
check "dry run: sysstat untouched" "$(grep -c '^HISTORY=7$' "$ROOT/etc/sysstat/sysstat")" "1"

# 2. a running fleet task defers ONLY the network step (exit 3)
printf '{"task_id":"abc","status":"running"}\n' > "$TASKS/abc.json"
OUT="$(run)"; RC=$?
check "busy: exit 3 (deferred)" "$RC" "3"
check "busy: netplan NOT written" "$([[ -e "$NETPLAN" ]] && echo yes || echo no)" "no"
check "busy: says DEFERRED" "$(grep -c 'DEFERRED: /etc/netplan' <<<"$OUT")" "1"
check "busy: other files written" "$(nfiles)" "9"
check "busy: watchdog executable" "$(mode_of "$ROOT/usr/local/sbin/rl-net-watchdog")" "755"
check "busy: sysstat HISTORY=28" "$(grep -c '^HISTORY=28$' "$ROOT/etc/sysstat/sysstat")" "1"
check "never restarts docker/containerd" "$(grep -cE 'restart (docker|containerd)' <<<"$OUT")" "0"

# 3. an admission hold alone also counts as busy
rm -f "$TASKS/abc.json"
printf '{"heavy_running":[{"key":"x"}],"heavy_waiting":[]}\n' > "$TMP/admission.json"
run >/dev/null; RC=$?
check "admission hold: still deferred" "$RC" "3"

# 4. --force applies the network step while busy; it is 0600
OUT="$(run --force)"; RC=$?
check "force: exit 0" "$RC" "0"
check "force: netplan written" "$([[ -e "$NETPLAN" ]] && echo yes || echo no)" "yes"
check "force: netplan mode 600" "$(mode_of "$NETPLAN")" "600"
check "force: eth0 reconfigure planned" "$(grep -c 'networkctl reconfigure eth0' <<<"$OUT")" "1"

# 5. idle + second run → nothing to do, nothing rewritten (idempotent)
rm -f "$TMP/admission.json"
mkdir -p "$ROOT/var/lib/rl-fake-pkg"
touch "$ROOT/var/lib/rl-fake-pkg/"{systemd-zram-generator,earlyoom,qemu-guest-agent}
BEFORE="$(find "$ROOT" -type f -exec md5 -q {} + 2>/dev/null || find "$ROOT" -type f -exec md5sum {} +)"
OUT="$(run --dry-run)"
check "second dry run: nothing to do" "$(tail -n1 <<<"$OUT")" "apply-resilience: nothing to do — already applied"
OUT="$(run)"; RC=$?
check "second run: exit 0" "$RC" "0"
check "second run: no actions" "$(grep -cE 'would run|skip \(no-system\)|wrote:' <<<"$OUT")" "0"
AFTER="$(find "$ROOT" -type f -exec md5 -q {} + 2>/dev/null || find "$ROOT" -type f -exec md5sum {} +)"
check "second run: files byte-identical" "$AFTER" "$BEFORE"

# 6. installed watchdog == the repo copy
check "watchdog copied verbatim" "$(cmp -s "$ROOT/usr/local/sbin/rl-net-watchdog" "$REPO_ROOT/rl-infra/guest/net-watchdog.sh" && echo same)" "same"

# 7. earlyoom acts on RAM pressure alone: it kills only when available RAM is
#    under -m AND free swap is under -s, so the swap gate must always be met
#    (-s 100,100 — both stages; a lone `-s 100` leaves the kill stage at 50 %).
EO="$(grep '^EARLYOOM_ARGS=' "$ROOT/etc/default/earlyoom")"
check "earlyoom: swap gate always met (-s 100,100)" "$(grep -cE -- '(^|[ "])-s 100,100( |")' <<<"$EO")" "1"
check "earlyoom: RAM thresholds -m 6,3" "$(grep -cE -- '(^|[ "])-m 6,3( |")' <<<"$EO")" "1"

echo "$CURRENT_TEST_FILE: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
