#!/usr/bin/env bash
# ROK-2400 — rl-infra/guest/net-watchdog.sh with stubbed ip / networkctl /
# systemctl: healthy → no action; no IPv4 / no default route / networkd
# `failed` → one reconfigure; rate limit; escalation to a networkd restart.
set -uo pipefail

CURRENT_TEST_FILE="rl-infra-net-watchdog.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
WATCHDOG="$REPO_ROOT/rl-infra/guest/net-watchdog.sh"

PASS=0; FAIL=0; FAILED=()
check() { # check <label> <actual> <expected>
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
STUBS="$TMP/stubs"; mkdir -p "$STUBS"
CALLS="$TMP/calls.log"
# Stub behaviour is driven by files: $TMP/has-addr, $TMP/has-route, $TMP/setup
cat > "$STUBS/ip" <<STUB
#!/usr/bin/env bash
case "\$*" in
  "-4 -o addr show dev eth0") [[ -e "$TMP/has-addr" ]] && echo "2: eth0    inet 192.168.0.132/24 brd 192.168.0.255 scope global dynamic eth0" ;;
  "-4 route show default") [[ -e "$TMP/has-route" ]] && echo "default via 192.168.0.1 dev eth0 proto dhcp" ;;
esac
exit 0
STUB
cat > "$STUBS/networkctl" <<STUB
#!/usr/bin/env bash
case "\$1" in
  list) echo "  2 eth0 ether routable \$(cat "$TMP/setup" 2>/dev/null || echo configured)" ;;
  *) echo "networkctl \$*" >> "$CALLS" ;;
esac
STUB
cat > "$STUBS/systemctl" <<STUB
#!/usr/bin/env bash
echo "systemctl \$*" >> "$CALLS"
STUB
chmod +x "$STUBS"/*

run_wd() { # run_wd <now>
    RL_NETWD_STATE_DIR="$TMP/state" RL_NETWD_NOW="$1" RL_NETWD_MIN_INTERVAL=300 \
    RL_NETWD_ESCALATE_AFTER=3 RL_NETWD_IP="$STUBS/ip" RL_NETWD_NETWORKCTL="$STUBS/networkctl" \
    RL_NETWD_SYSTEMCTL="$STUBS/systemctl" bash "$WATCHDOG"
}
calls() { [[ -f "$CALLS" ]] && cat "$CALLS"; }
reset() { rm -rf "$TMP/state" "$CALLS" "$TMP/setup"; touch "$TMP/has-addr" "$TMP/has-route"; }

# 1. healthy → no action, no output
reset
OUT="$(run_wd 1000)"; RC=$?
check "healthy: exit 0" "$RC" "0"
check "healthy: no recovery call" "$(calls)" ""
check "healthy: silent" "$OUT" ""

# 2. eth0 lost its IPv4 → exactly one reconfigure + journal line
reset; rm -f "$TMP/has-addr"
OUT="$(run_wd 1000)"
check "no IPv4: reconfigure once" "$(calls)" "networkctl reconfigure eth0"
check "no IPv4: log line" "$(grep -c '^net-watchdog: eth0 lost address, reconfiguring' <<<"$OUT")" "1"

# 3. still broken 60s later → rate-limited, no second reconfigure
OUT="$(run_wd 1060)"
check "rate limit: no second call" "$(calls | wc -l | tr -d ' ')" "1"
check "rate limit: says suppressed" "$(grep -c 'suppressed (rate limit' <<<"$OUT")" "1"

# 4. after the window → reconfigure again (attempt 2), then 3
run_wd 1400 >/dev/null; run_wd 1800 >/dev/null
check "after window: attempts 2+3 reconfigure" "$(calls | grep -c 'networkctl reconfigure eth0')" "3"

# 5. 4th unhealthy attempt escalates to a networkd restart — never a reboot
OUT="$(run_wd 2200)"
check "escalation: networkd restarted" "$(calls | grep -c 'systemctl restart systemd-networkd.service')" "1"
check "never reboots" "$(calls | grep -ci 'reboot\|poweroff')" "0"

# 6. healthy again → counter cleared, no action
touch "$TMP/has-addr"; : > "$CALLS"
OUT="$(run_wd 2600)"
check "recovered: no call" "$(calls)" ""
check "recovered: counter reset" "$(cat "$TMP/state/attempts")" "0"

# 7. address present but default route missing → reconfigure
reset; rm -f "$TMP/has-route"
OUT="$(run_wd 1000)"
check "no default route: reconfigure" "$(calls)" "networkctl reconfigure eth0"
check "no default route: log line" "$(grep -c 'eth0 lost default route, reconfiguring' <<<"$OUT")" "1"

# 8. networkd reports the link `failed` (the 2026-12-01 trigger) → reconfigure
reset; echo failed > "$TMP/setup"
OUT="$(run_wd 1000)"
check "networkd failed: reconfigure" "$(calls)" "networkctl reconfigure eth0"

echo "$CURRENT_TEST_FILE: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
