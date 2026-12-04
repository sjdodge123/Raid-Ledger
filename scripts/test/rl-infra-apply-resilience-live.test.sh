#!/usr/bin/env bash
# ROK-2400 review fixes — rl-infra/guest/apply-resilience.sh with its system
# commands RUN against PATH stubs (RL_APPLY_RUN_SYSTEM=1, fake --root):
# a failed step exits 1 and names itself; "already applied" needs live state,
# not just matching files; the eth0 netplan step validates first, arms and
# cancels its revert timer, and restores the previous file when generate is
# rejected or eth0 loses its address.
set -uo pipefail

CURRENT_TEST_FILE="rl-infra-apply-resilience-live.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
APPLY="$REPO_ROOT/rl-infra/guest/apply-resilience.sh"

PASS=0; FAIL=0
check() { # check <label> <actual> <expected>
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}
has() { grep -qE -- "$2" <<<"$1" && echo yes || echo no; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ROOT="$TMP/root"; BIN="$TMP/bin"; LOG="$TMP/calls.log"
mkdir -p "$ROOT/etc/netplan" "$ROOT/var/lib/rl-fake-pkg" "$TMP/tasks" "$BIN"
touch "$ROOT/var/lib/rl-fake-pkg/"{systemd-zram-generator,earlyoom,qemu-guest-agent}
NETPLAN="$ROOT/etc/netplan/90-rl-eth0-resilience.yaml"

cat > "$BIN/stub" <<'S'
#!/usr/bin/env bash
n="$(basename "$0")"; echo "$n $*" >> "$STUB_LOG"
if [[ -n "${STUB_FAIL:-}" && "$n $*" =~ $STUB_FAIL ]]; then exit 1; fi
case "$n" in
  systemctl) case "$1" in
      is-enabled|is-active) [[ " ${STUB_LIVE_UNITS:-} " == *" ${3:-} "* ]]; exit ;;
      show) echo 0 ;;
    esac ;;
  swapon) [[ "${STUB_SWAP:-1}" == 1 ]] && echo /dev/zram0 ;;
  sysctl) case "$*" in "-n vm.swappiness") echo 100 ;; "-n vm.min_free_kbytes") echo 131072 ;; esac ;;
  ip) [[ "${STUB_ADDR:-1}" == 1 ]] && echo "2: eth0    inet 192.168.0.132/24 brd 192.168.0.255 scope global eth0" ;;
  netplan)
    [[ "$1" == get ]] && { echo "${STUB_DHCP4:-true}"; exit 0; }
    if [[ "$1" == generate ]]; then
      [[ "${STUB_GENERATE_RC:-0}" != 0 ]] && { echo "netplan: bad YAML" >&2; exit 1; }
      r="$STUB_ROOT"; [[ "${2:-}" == --root-dir ]] && r="$3"
      mkdir -p "$r/run/systemd/network"; f="$r/run/systemd/network/10-netplan-eth0.network"
      printf '[Match]\nName=eth0\n[Network]\nDHCP=ipv4\n' > "$f"
      grep -qs 'critical: true' "$r/etc/netplan/90-rl-eth0-resilience.yaml" && echo KeepConfiguration=true >> "$f"
    fi ;;
esac
exit 0
S
chmod +x "$BIN/stub"
for c in systemctl swapon sysctl ip netplan networkctl systemd-run systemd-tmpfiles apt-get logger sleep; do ln -s stub "$BIN/$c"; done

LIVE_ALL="earlyoom.service rl-net-watchdog.timer"
run() { # run [args] — env STUB_* set by the caller
    : > "$LOG"
    PATH="$BIN:$PATH" STUB_LOG="$LOG" STUB_ROOT="$ROOT" RL_APPLY_RUN_SYSTEM=1 RL_NET_VERIFY_SECS=5 \
        RL_TASKS_DIR="$TMP/tasks" RL_ADMISSION_FILE="$TMP/none.json" bash "$APPLY" --root "$ROOT" "$@"
}
order() { # order <first-regex> <second-regex> — line of first < line of second
    local a b; a="$(grep -nE -- "$1" "$LOG" | head -1 | cut -d: -f1)"; b="$(grep -nE -- "$2" "$LOG" | tail -1 | cut -d: -f1)"
    [[ -n "$a" && -n "$b" && "$a" -lt "$b" ]] && echo yes || echo no
}

# 1. first apply: netplan preflighted, timer armed after generate, cancelled after verify
OUT="$(STUB_LIVE_UNITS="$LIVE_ALL" run)"; RC=$?
check "apply: exit 0" "$RC" "0"
check "apply: netplan written" "$(grep -c 'critical: true' "$NETPLAN" 2>/dev/null)" "1"
check "apply: preflight on a copy before the real generate" "$(order '^netplan generate --root-dir' '^netplan generate$')" "yes"
check "apply: dhcp4 preflight" "$(grep -c '^netplan get ethernets.eth0.dhcp4' "$LOG")" "1"
check "apply: revert timer armed after generate" "$(order '^netplan generate$' '^systemd-run --unit=rl-netplan-revert --on-active=120s /bin/sh')" "yes"
check "apply: timer cancelled after reconfigure" "$(order '^networkctl reconfigure eth0' '^systemctl stop rl-netplan-revert.timer')" "yes"
check "apply: no previous file → revert deletes" "$(grep -c "rm -f '$NETPLAN'" "$ROOT/var/lib/rl-resilience/netplan-revert.sh")" "1"
check "apply: never restarts docker/containerd" "$(grep -cE 'restart (docker|containerd)' "$LOG")" "0"

# 2. files match AND state live → already applied, nothing run
OUT="$(STUB_LIVE_UNITS="$LIVE_ALL" run)"; RC=$?
check "second run: exit 0" "$RC" "0"
check "second run: already applied" "$(tail -n1 <<<"$OUT")" "apply-resilience: nothing to do — already applied"
check "second run: nothing mutating" "$(grep -cE '^(systemctl (restart|enable|stop|daemon-reload)|networkctl|systemd-run)' "$LOG")" "0"

# 3. files match but earlyoom inactive + zram0 absent → NOT applied; activations re-run
OUT="$(STUB_LIVE_UNITS="rl-net-watchdog.timer" STUB_SWAP=0 run)"; RC=$?
check "state: exit 0" "$RC" "0"
check "state: earlyoom pending" "$(has "$OUT" 'PENDING: /etc/default/earlyoom')" "yes"
check "state: zram pending" "$(has "$OUT" 'PENDING: /etc/systemd/zram-generator.conf')" "yes"
check "state: not 'already applied'" "$(has "$OUT" 'already applied')" "no"
check "state: earlyoom restarted" "$(grep -c '^systemctl restart earlyoom.service' "$LOG")" "1"
check "state: zram0 set up again" "$(grep -c '^systemctl restart systemd-zram-setup@zram0.service' "$LOG")" "1"

# 4. a failed step → exit 1, step named, no success line
OUT="$(STUB_LIVE_UNITS="rl-net-watchdog.timer" STUB_FAIL='^systemctl restart earlyoom' run)"; RC=$?
check "failed step: exit 1" "$RC" "1"
check "failed step: named" "$(has "$OUT" "FAILED: 'systemctl restart earlyoom.service' exited 1")" "yes"
check "failed step: no success line" "$(has "$OUT" 'applied [0-9]+ change|already applied')" "no"

# 5. eth0 loses its address after reconfigure → previous file restored, exit 1
printf 'network:\n  version: 2\n# old\n' > "$NETPLAN"; OLD="$(cat "$NETPLAN")"
OUT="$(STUB_LIVE_UNITS="$LIVE_ALL" STUB_ADDR=0 run)"; RC=$?
check "no address: exit 1" "$RC" "1"
check "no address: says it reverts" "$(has "$OUT" 'did not hold an IPv4 address.*restoring the previous netplan file')" "yes"
check "no address: previous file restored" "$(cat "$NETPLAN")" "$OLD"
check "no address: revert re-applied networkd" "$(order '^systemd-run' '^networkctl reload')" "yes"

# 6. real generate rejects the file (preflight passed) → restored, no timer armed
OUT="$(STUB_LIVE_UNITS="$LIVE_ALL" STUB_FAIL='^netplan generate$' run)"; RC=$?
check "generate rejected: exit 1" "$RC" "1"
check "generate rejected: previous file restored" "$(cat "$NETPLAN")" "$OLD"
check "generate rejected: no timer, no reload" "$(grep -cE '^(systemd-run|networkctl reload)' "$LOG")" "0"

# 7. preflight failures write nothing: merged config invalid; eth0 not DHCP
OUT="$(STUB_LIVE_UNITS="$LIVE_ALL" STUB_GENERATE_RC=1 run)"; RC=$?
check "preflight generate: exit 1" "$RC" "1"
check "preflight generate: named" "$(has "$OUT" 'FAILED: netplan preflight: the merged config does not generate')" "yes"
check "preflight generate: file untouched" "$(cat "$NETPLAN")" "$OLD"
OUT="$(STUB_LIVE_UNITS="$LIVE_ALL" STUB_DHCP4=false run --dry-run)"; RC=$?
check "preflight dhcp4 (dry run too): exit 1" "$RC" "1"
check "preflight dhcp4: named" "$(has "$OUT" "dhcp4 is 'false'")" "yes"
check "preflight dhcp4: file untouched" "$(cat "$NETPLAN")" "$OLD"

echo "$CURRENT_TEST_FILE: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
