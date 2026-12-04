#!/usr/bin/env bash
# ROK-2400 — self-healing network watchdog for the rl-infra VM.
#
# Why: on 2026-12-01 a guest OOM storm stalled systemd-networkd; one netlink
# request timed out and networkd put eth0 in the `failed` state. A failed link
# is no longer managed, so its DHCPv4 client stopped. The lease ran out ~16 h
# later and the VM sat "running" with no IPv4 for 21 h until a manual
# `qm reset`. See planning-artifacts/story-notes/overnight-2026-12-04/RC-FLEET-HANGS.md.
#
# Run by rl-net-watchdog.timer every minute. Healthy = eth0 has an IPv4
# address, a default route exists, and networkd does not report the link as
# `failed`. Otherwise: `networkctl reconfigure eth0`, rate-limited. After
# RL_NETWD_ESCALATE_AFTER consecutive unhealthy reconfigures it restarts
# systemd-networkd instead. It NEVER reboots the VM.
#
# Env knobs (tests point the commands at stubs):
#   RL_NETWD_IFACE              eth0
#   RL_NETWD_STATE_DIR          /var/lib/rl-net-watchdog (systemd StateDirectory)
#   RL_NETWD_MIN_INTERVAL       300   seconds between two recovery actions
#   RL_NETWD_ESCALATE_AFTER     3     reconfigures before a networkd restart
#   RL_NETWD_NOW                (epoch override, tests only)
#   RL_NETWD_IP / RL_NETWD_NETWORKCTL / RL_NETWD_SYSTEMCTL   command paths
set -uo pipefail

IFACE="${RL_NETWD_IFACE:-eth0}"
STATE_DIR="${RL_NETWD_STATE_DIR:-/var/lib/rl-net-watchdog}"
MIN_INTERVAL="${RL_NETWD_MIN_INTERVAL:-300}"
ESCALATE_AFTER="${RL_NETWD_ESCALATE_AFTER:-3}"
IP_CMD="${RL_NETWD_IP:-ip}"
NETWORKCTL="${RL_NETWD_NETWORKCTL:-networkctl}"
SYSTEMCTL="${RL_NETWD_SYSTEMCTL:-systemctl}"
NOW="${RL_NETWD_NOW:-$(date +%s)}"

LAST_FILE="$STATE_DIR/last-action"
COUNT_FILE="$STATE_DIR/attempts"

log() { echo "net-watchdog: $*"; }

read_num() { # read_num <file> -> integer or 0
    local v=""
    [[ -r "$1" ]] && v="$(head -n1 "$1" 2>/dev/null)"
    [[ "$v" =~ ^[0-9]+$ ]] && echo "$v" || echo 0
}

# Prints the problem (empty when healthy).
diagnose() {
    if ! "$IP_CMD" -4 -o addr show dev "$IFACE" 2>/dev/null | grep -q ' inet '; then
        echo "lost address"; return
    fi
    if [[ -z "$("$IP_CMD" -4 route show default 2>/dev/null)" ]]; then
        echo "lost default route"; return
    fi
    # `networkctl list --no-legend eth0` → IDX LINK TYPE OPERATIONAL SETUP
    local setup
    setup="$("$NETWORKCTL" list --no-pager --no-legend "$IFACE" 2>/dev/null | awk 'NR==1{print $5}')"
    if [[ "$setup" == "failed" ]]; then
        echo "networkd link state failed"; return
    fi
}

mkdir -p "$STATE_DIR" 2>/dev/null || true
PROBLEM="$(diagnose)"

if [[ -z "$PROBLEM" ]]; then
    if [[ "$(read_num "$COUNT_FILE")" -gt 0 ]]; then
        log "$IFACE healthy again, clearing attempt counter"
        echo 0 > "$COUNT_FILE"
    fi
    exit 0
fi

LAST="$(read_num "$LAST_FILE")"
if (( LAST > 0 && NOW - LAST < MIN_INTERVAL )); then
    log "$IFACE $PROBLEM, recovery suppressed (rate limit: last action $((NOW - LAST))s ago, min ${MIN_INTERVAL}s)"
    exit 0
fi

ATTEMPTS=$(( $(read_num "$COUNT_FILE") + 1 ))
echo "$NOW" > "$LAST_FILE"
echo "$ATTEMPTS" > "$COUNT_FILE"

if (( ATTEMPTS > ESCALATE_AFTER )); then
    log "$IFACE $PROBLEM after $((ATTEMPTS - 1)) reconfigures, restarting systemd-networkd"
    "$SYSTEMCTL" restart systemd-networkd.service || log "systemd-networkd restart failed (rc=$?)"
    echo 0 > "$COUNT_FILE"
    exit 0
fi

log "$IFACE $PROBLEM, reconfiguring (attempt $ATTEMPTS)"
"$NETWORKCTL" reconfigure "$IFACE" || log "networkctl reconfigure $IFACE failed (rc=$?)"
exit 0
