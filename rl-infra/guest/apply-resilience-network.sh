# shellcheck shell=bash
# ROK-2400 — the eth0 netplan step of apply-resilience.sh (sourced, never run
# alone; uses its say/sys/fail_step/live/state_ok/write_file helpers).
#
# Order, so a bad file can never be left behind to break the next boot:
#   1. preflight (also in --dry-run): cloud-init's eth0 must be the DHCP
#      definition we merge over, and the merged config must pass
#      `netplan generate --root-dir <copy>` with KeepConfiguration for eth0;
#   2. keep the previous file, write a revert script, write the new file;
#   3. `netplan generate` for real — a rejection reverts at once;
#   4. arm a transient systemd timer (survives the SSH session dropping) that
#      runs the revert script after RL_NET_REVERT_AFTER seconds;
#   5. networkctl reload + reconfigure eth0;
#   6. eth0 must hold an IPv4 address and a default route, networkd must report
#      it routable + configured, with KeepConfiguration, for 3 s in a row within
#      RL_NET_VERIFY_SECS — then the timer is cancelled (and must not have
#      fired); otherwise the previous file is restored now.
# Steps 3-6 run DETACHED from the SSH session (own process, stdio to
# $STATE_DIR/netplan-confirm.log, HUP/PIPE ignored): the reconfigure blip can
# drop the session, and that must not kill the step that cancels the timer.
NET_PREV="$STATE_DIR/90-rl-eth0-resilience.yaml.prev"
NET_REVERT="$STATE_DIR/netplan-revert.sh"
NET_UNIT=rl-netplan-revert
# shellcheck disable=SC2034  # DEFERRED is read by apply-resilience.sh

network_step() {
    local need=0 busy
    file_matches "$NET_PATH" || need=1
    if (( ! need )) && ! state_ok network; then
        need=1; say "PENDING: $NET_PATH is in place but networkd's eth0 file has no KeepConfiguration"
    fi
    if (( ! need )); then say "ok: $NET_PATH unchanged"; return 0; fi
    busy="$(fleet_busy)"
    if [[ -n "$busy" ]] && (( ! FORCE )); then
        DEFERRED=1; say "DEFERRED: $NET_PATH (touches eth0) — $busy; re-run when idle or pass --force"
        return 0
    fi
    CHANGES=$((CHANGES + 1))
    net_preflight || return 1
    if (( DRY_RUN )); then
        say "would write: $NET_PATH (mode 0600)"; show_diff "$NET_PATH"
        say "would run: netplan generate; networkctl reload + reconfigure eth0 under a ${NET_REVERT_AFTER}s revert timer ($NET_UNIT), cancelled once eth0 keeps its address"
        return 0
    fi
    if ! live; then
        write_file "$NET_PATH" 0600
        say "skip (no-system): netplan generate; networkctl reload; networkctl reconfigure eth0"
        return 0
    fi
    net_apply_live
}

net_preflight() {
    live || return 0
    local dhcp tmp
    dhcp="$(netplan get ethernets.eth0.dhcp4 2>/dev/null)"
    if [[ "$dhcp" != "true" ]]; then
        fail_step "netplan preflight: ethernets.eth0.dhcp4 is '${dhcp:-unset}', expected 'true' — the override would define a DHCP-less eth0; nothing written"
        return 1
    fi
    tmp="$(mktemp -d)" || { fail_step "netplan preflight: mktemp"; return 1; }
    mkdir -p "$tmp/etc/netplan"
    cp -p "$ROOT"/etc/netplan/*.yaml "$tmp/etc/netplan/" 2>/dev/null
    content_of "$NET_PATH" > "$tmp$NET_PATH" && chmod 600 "$tmp$NET_PATH"
    if ! netplan generate --root-dir "$tmp" >"$tmp/generate.log" 2>&1; then
        fail_step "netplan preflight: the merged config does not generate: $(tr '\n' ' ' <"$tmp/generate.log")"
        rm -rf "$tmp"; return 1
    fi
    if ! grep -qsE '^(KeepConfiguration=(true|yes|static)|CriticalConnection=(true|yes))' "$tmp"/run/systemd/network/*eth0*.network; then
        fail_step "netplan preflight: the merged config gives eth0 no KeepConfiguration (is cloud-init's interface id 'eth0'?)"
        rm -rf "$tmp"; return 1
    fi
    rm -rf "$tmp"
    say "preflight ok: merged netplan config generates and gives eth0 KeepConfiguration"
}

write_revert_script() {
    local tgt="$ROOT$NET_PATH"
    cat > "$NET_REVERT" <<X || { fail_step "write $NET_REVERT"; return 1; }
#!/bin/sh
# Written by apply-resilience.sh (ROK-2400): put back the eth0 netplan state
# from before the last apply, then let networkd pick it up.
if [ -f '$NET_PREV' ]; then cp -p '$NET_PREV' '$tgt'; else rm -f '$tgt'; fi
netplan generate && networkctl reload && networkctl reconfigure eth0
rc=\$?
logger -t apply-resilience "eth0 netplan override reverted (rc=\$rc)" 2>/dev/null
exit \$rc
X
    chmod 0700 "$NET_REVERT"
}

net_revert() { # net_revert <reason>
    fail_step "eth0 step: $1 — restoring the previous netplan file"
    systemctl stop "$NET_UNIT.timer" >/dev/null 2>&1
    if /bin/sh "$NET_REVERT"; then say "reverted: previous eth0 netplan state restored and applied"
    else fail_step "revert script failed — check /etc/netplan, then: netplan generate && networkctl reload"; fi
}

eth0_link_ok() { # networkctl list: IDX LINK TYPE OPERATIONAL SETUP
    [[ "$(networkctl list --no-legend eth0 2>/dev/null | awk '{print $4, $5}')" == "routable configured" ]]
}
eth0_has_route() { [[ -n "$(ip -4 route show default dev eth0 2>/dev/null)" ]]; }

net_verify() {
    local i ok=0
    for (( i = 0; i < NET_VERIFY_SECS; i++ )); do
        if eth0_has_addr && eth0_has_route && eth0_link_ok && keepconf_live; then
            ok=$((ok + 1)); (( ok >= 3 )) && return 0
        else
            ok=0
        fi
        sleep 1
    done
    return 1
}

net_apply_live() {
    mkdir -p "$STATE_DIR" || { fail_step "mkdir $STATE_DIR"; return 1; }
    rm -f "$NET_PREV"
    if [[ -f "$ROOT$NET_PATH" ]]; then
        cp -p "$ROOT$NET_PATH" "$NET_PREV" || { fail_step "back up $NET_PATH"; return 1; }
    fi
    write_revert_script || return 1
    write_file "$NET_PATH" 0600 || return 1
    net_confirm_detached
}

# Run net_commit in its own process that outlives this shell: if the SSH
# session drops (most likely during the reconfigure), it still verifies and
# cancels or reverts. Its FAILED lines are carried back into FAILED_STEPS.
net_confirm_detached() {
    local log="$STATE_DIR/netplan-confirm.log" pid rc line
    : > "$log" || { fail_step "write $log"; return 1; }
    say "eth0 confirm step detached (survives an SSH drop); log: ${log#"$ROOT"}"
    ( trap '' HUP PIPE; net_commit ) </dev/null >"$log" 2>&1 &
    pid=$!
    wait "$pid"; rc=$?
    cat "$log"
    while IFS= read -r line; do
        [[ "$line" == "apply-resilience: FAILED: "* ]] && FAILED_STEPS+=("${line#apply-resilience: FAILED: }")
    done < "$log"
    return "$rc"
}

net_commit() {
    if ! sys netplan generate; then net_revert "netplan generate rejected the new file"; return 1; fi
    systemctl stop "$NET_UNIT.timer" >/dev/null 2>&1
    systemctl reset-failed "$NET_UNIT.timer" "$NET_UNIT.service" >/dev/null 2>&1
    if ! sys systemd-run --unit="$NET_UNIT" --on-active="${NET_REVERT_AFTER}s" /bin/sh "$NET_REVERT"; then
        net_revert "could not arm the revert timer"; return 1
    fi
    if ! { sys networkctl reload && sys networkctl reconfigure eth0; }; then
        net_revert "networkctl failed"; return 1
    fi
    if ! net_verify; then
        net_revert "eth0 did not hold an IPv4 address, a default route and a routable/configured link with KeepConfiguration within ${NET_VERIFY_SECS}s"
        return 1
    fi
    net_cancel_timer
}

net_cancel_timer() {
    local started
    if ! systemctl stop "$NET_UNIT.timer" >/dev/null 2>&1 && systemctl is-active --quiet "$NET_UNIT.timer"; then
        fail_step "eth0 step: could not cancel the revert timer — run 'systemctl stop $NET_UNIT.timer' within ${NET_REVERT_AFTER}s"
        return 1
    fi
    # Fired already? Its service has a start time, or (once garbage-collected)
    # the revert has put the previous file back.
    started="$(systemctl show -p ExecMainStartTimestampMonotonic --value "$NET_UNIT.service" 2>/dev/null)"
    if [[ -n "$started" && "$started" != 0 ]] || ! file_matches "$NET_PATH" || ! keepconf_live; then
        fail_step "eth0 step: the revert timer fired before the cancel — the previous file is back; re-run"
        return 1
    fi
    say "eth0 verified (address, default route, routable/configured, KeepConfiguration); revert timer cancelled"
}
