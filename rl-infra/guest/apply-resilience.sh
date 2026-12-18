#!/usr/bin/env bash
# ROK-2400 — apply the memory + network resilience settings to the LIVE
# rl-infra VM without re-provisioning. Fresh VMs get the same files from
# rl-infra/proxmox/cloud-init.yaml (scripts/test/rl-infra-cloud-init.test.sh
# fails if the two drift apart).
#
# Usage (on the VM, once, after deploy.sh has synced /srv/rl-infra):
#   sudo bash /srv/rl-infra/guest/apply-resilience.sh --dry-run   # show what would change
#   sudo bash /srv/rl-infra/guest/apply-resilience.sh             # apply
#
# Idempotent and state-based: a group counts as applied only when its file
# matches AND its runtime state is live (zram0 swapping, sysctls set, units
# enabled + active, networkd's generated eth0 file has KeepConfiguration). A
# group whose file matches but whose state is not live is activated again.
# It never restarts docker or containerd. The eth0 step runs only when no
# fleet task is running and no admission hold is active, unless --force; it
# validates with `netplan generate`, keeps the previous file, and arms a
# transient systemd timer that reverts the override unless eth0 keeps its
# address (the timer survives the SSH session dropping).
#
# Exit: 0 ok · 1 a step FAILED (named in the output) · 2 usage · 3 eth0 deferred
# Flags:
#   --dry-run   print what would change; write nothing, run only read-only probes
#   --force     apply the network step even while fleet tasks are running
#   --root DIR  write under DIR instead of / (tests); implies no system commands
# Env (tests): RL_TASKS_DIR, RL_ADMISSION_FILE, RL_APPLY_NO_SYSTEM=1,
#   RL_APPLY_RUN_SYSTEM=1 (run commands — PATH stubs — even under --root),
#   RL_NET_VERIFY_SECS (45), RL_NET_REVERT_AFTER (120)
set -uo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DRY_RUN=0; FORCE=0; ROOT=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) DRY_RUN=1; shift ;;
        --force) FORCE=1; shift ;;
        --root) ROOT="${2:?--root needs a dir}"; shift 2 ;;
        -h|--help) sed -n '2,29p' "$0"; exit 0 ;;
        *) echo "apply-resilience: unknown arg: $1" >&2; exit 2 ;;
    esac
done
NO_SYSTEM="${RL_APPLY_NO_SYSTEM:-0}"
[[ -n "$ROOT" ]] && NO_SYSTEM=1
[[ "${RL_APPLY_RUN_SYSTEM:-0}" == "1" ]] && NO_SYSTEM=0
RL_TASKS_DIR="${RL_TASKS_DIR:-/srv/rl-infra/state/tasks}"
RL_ADMISSION_FILE="${RL_ADMISSION_FILE:-/srv/rl-infra/state/admission.json}"
NET_VERIFY_SECS="${RL_NET_VERIFY_SECS:-45}"
NET_REVERT_AFTER="${RL_NET_REVERT_AFTER:-120}"
if (( NET_REVERT_AFTER < NET_VERIFY_SECS + 60 )); then # margin for a slow networkctl on a wedged networkd
    echo "apply-resilience: RL_NET_REVERT_AFTER ($NET_REVERT_AFTER) must be >= RL_NET_VERIFY_SECS ($NET_VERIFY_SECS) + 60" >&2; exit 2
fi
STATE_DIR="$ROOT/var/lib/rl-resilience"
NET_PATH=/etc/netplan/90-rl-eth0-resilience.yaml
PACKAGES=(systemd-zram-generator earlyoom qemu-guest-agent)

if (( ! DRY_RUN )) && [[ -z "$ROOT" ]] && (( ! NO_SYSTEM )) && [[ "$(id -u)" != "0" ]]; then
    echo "apply-resilience: run with sudo (or --dry-run)" >&2; exit 2
fi

CHANGES=0; DEFERRED=0; ACT=" "; FAILED_STEPS=()
say() { echo "apply-resilience: $*"; }
live() { (( ! NO_SYSTEM )); }
fail_step() { FAILED_STEPS+=("$1"); say "FAILED: $1"; }
sys() { # run a mutating system command, or print it in dry-run / test mode
    if (( DRY_RUN )); then say "would run: $*"; return 0; fi
    if (( NO_SYSTEM )); then say "skip (no-system): $*"; return 0; fi
    say "run: $*"
    "$@"; local rc=$?
    (( rc )) && fail_step "'$*' exited $rc"
    return "$rc"
}

# ---- desired file contents -------------------------------------------------
content_of() {
    case "$1" in
    /etc/systemd/zram-generator.conf) cat <<'X'
# ROK-2400 — compressed swap in RAM (zstd, ~2-3:1 for Node heaps). The guest
# had no swap at all, so a memory spike went straight to a global OOM storm.
[zram0]
zram-size = ram / 4
compression-algorithm = zstd
swap-priority = 100
X
    ;;
    /etc/sysctl.d/99-rl-resilience.conf) cat <<'X'
# ROK-2400 — sorts after 99-rl-infra.conf, so these win.
# With zram as the only swap, swap early: compressed RAM is cheaper than
# evicting sshd/dockerd code pages and thrashing them back in.
vm.swappiness=100
# Keep 128 MiB free so networkd/sshd can still allocate under pressure.
vm.min_free_kbytes=131072
X
    ;;
    /etc/default/earlyoom) cat <<'X'
# ROK-2400 — kill a runaway test process in seconds instead of letting the VM
# thrash for 15-40 min. Regexes match the process name (comm, 15 chars).
# --prefer: MainThread is the comm of the multi-GiB Node test processes (the
#   2026-12-01 global OOM killed three, 3.7-5 GB each); node/jest/vitest/tsc/
#   esbuild are jest/vitest workers and builds; chrome/chromium/headless_shell
#   are Playwright browsers. All preferred names get the same bonus, so among
#   them earlyoom still picks the largest RSS: a multi-GiB test process goes
#   before a few-hundred-MB browser renderer.
# --avoid: the control plane and the env databases/proxy.
# -m 6,3 -s 100,100: earlyoom signals only when available RAM is under -m AND
#   free swap is under -s. The runners' memswap_limit keeps their pages out of
#   zram, so swap can stay mostly free while RAM runs out; -s 100,100 makes the
#   swap condition always true, so RAM alone decides (SIGTERM at 6 %, SIGKILL
#   at 3 %). Both values are explicit: a lone `-s 100` sets the kill stage to
#   half of it (50 %), which would gate SIGKILL on swap again.
# No quotes or `$` here: systemd splits $EARLYOOM_ARGS on spaces verbatim.
EARLYOOM_ARGS="-m 6,3 -s 100,100 -r 3600 --prefer ^(MainThread|node|jest|vitest|tsc|esbuild|playwright|chrome|chromium|headless_shell|npm|npx) --avoid ^(sshd|dockerd|containerd|systemd|postgres|traefik|mutagen|earlyoom|qemu-ga)"
X
    ;;
    /etc/systemd/system/docker.service.d/50-rl-oom-protect.conf|\
    /etc/systemd/system/systemd-networkd.service.d/50-rl-oom-protect.conf) cat <<'X'
# ROK-2400 — the fleet control plane must not be the OOM killer's pick.
# OOMScoreAdjust only: a MemoryMin here would be inert (system.slice has no
# memory.min, and cgroup v2 caps protection at the ancestor's), and a slice
# floor would pin unreclaimable RAM on an over-subscribed VM. earlyoom's
# --avoid list and vm.min_free_kbytes cover the rest. No drop-in for ssh
# (sshd already sets its listener to -1000 and gives sessions the start value,
# so a unit value would leak into every SSH session) or containerd (its unit
# already ships -999).
[Service]
OOMScoreAdjust=-900
X
    ;;
    "$NET_PATH") cat <<'X'
# ROK-2400 — merged over cloud-init's 50-cloud-init.yaml.
# critical: networkd KeepConfiguration — a DHCP address is never dropped, even
#   if networkd stops managing the link (the 2026-12-01 `eth0: Failed`).
# accept-ra: false — removes the RA/NDisc path whose netlink timeout failed it.
network:
  version: 2
  ethernets:
    eth0:
      critical: true
      accept-ra: false
X
    ;;
    /etc/systemd/journald.conf.d/50-rl-retention.conf) cat <<'X'
# ROK-2400 — the journal held ~3 days / 2 boots, so two hang incidents were
# unreadable by the time anyone looked. Keep it on disk and keep it longer.
[Journal]
Storage=persistent
SystemMaxUse=4G
MaxRetentionSec=30day
X
    ;;
    /usr/local/sbin/rl-net-watchdog) cat "$SELF_DIR/net-watchdog.sh" ;;
    /etc/systemd/system/rl-net-watchdog.service) cat "$SELF_DIR/rl-net-watchdog.service" ;;
    /etc/systemd/system/rl-net-watchdog.timer) cat "$SELF_DIR/rl-net-watchdog.timer" ;;
    esac
}

# path|mode|group — group decides the follow-up action and the state check
FILES=(
    "/etc/systemd/zram-generator.conf|0644|zram"
    "/etc/sysctl.d/99-rl-resilience.conf|0644|sysctl"
    "/etc/default/earlyoom|0644|earlyoom"
    "/etc/systemd/system/docker.service.d/50-rl-oom-protect.conf|0644|oom"
    "/etc/systemd/system/systemd-networkd.service.d/50-rl-oom-protect.conf|0644|oom"
    "/etc/systemd/journald.conf.d/50-rl-retention.conf|0644|journald"
    "/usr/local/sbin/rl-net-watchdog|0755|watchdog"
    "/etc/systemd/system/rl-net-watchdog.service|0644|watchdog"
    "/etc/systemd/system/rl-net-watchdog.timer|0644|watchdog"
    "$NET_PATH|0600|network"
)
OOM_UNITS=(docker systemd-networkd)

# ---- runtime state (read-only probes; always "ok" when there is no system) --
unit_live() { systemctl is-enabled --quiet "$1" 2>/dev/null && systemctl is-active --quiet "$1" 2>/dev/null; }
main_pid() { local p; p="$(systemctl show -p MainPID --value "$1.service" 2>/dev/null)"; [[ "$p" =~ ^[1-9][0-9]*$ ]] && echo "$p"; }
oom_live() {
    local u p
    for u in "${OOM_UNITS[@]}"; do
        p="$(main_pid "$u")" || continue
        (( $(cat "$ROOT/proc/$p/oom_score_adj" 2>/dev/null || echo 0) <= -900 )) || return 1
    done
}
keepconf_live() { grep -qsE '^(KeepConfiguration=(true|yes|static)|CriticalConnection=(true|yes))' "$ROOT"/run/systemd/network/*eth0*.network; }
eth0_has_addr() { local out; out="$(ip -4 -o addr show dev eth0 2>/dev/null)"; [[ "$out" == *" inet "* ]]; }
state_ok() {
    live || return 0
    case "$1" in
        zram) swapon --show=NAME --noheadings 2>/dev/null | grep -q zram0 ;;
        sysctl) [[ "$(sysctl -n vm.swappiness 2>/dev/null)" == 100 && "$(sysctl -n vm.min_free_kbytes 2>/dev/null)" == 131072 ]] ;;
        earlyoom) unit_live earlyoom.service ;;
        watchdog) unit_live rl-net-watchdog.timer ;;
        oom) oom_live ;;
        journald) [[ -d "$ROOT/var/log/journal" ]] ;;
        network) keepconf_live ;;
        *) return 0 ;;
    esac
}

# ---- fleet busy check (same sources the orchestrator uses) ------------------
fleet_busy() { # prints a reason when tasks run or admission holds are active
    local n=0 h=0 f
    if ! command -v jq >/dev/null 2>&1; then echo "jq missing, cannot read the task ledger"; return; fi
    if [[ -d "$RL_TASKS_DIR" ]]; then
        for f in "$RL_TASKS_DIR"/*.json; do
            [[ -e "$f" ]] || continue
            [[ "$(jq -r '.status // "running"' "$f" 2>/dev/null)" == "running" ]] && n=$((n + 1))
        done
    fi
    if [[ -s "$RL_ADMISSION_FILE" ]]; then
        h="$(jq -r '((.heavy_running // []) + (.heavy_waiting // [])) | length' "$RL_ADMISSION_FILE" 2>/dev/null || echo 0)"
    fi
    (( n > 0 || h > 0 )) && echo "$n running fleet task(s), $h admission hold(s)"
}

write_file() { # write_file <path> <mode> — atomic, content from content_of
    local target="$ROOT$1"
    mkdir -p "$(dirname "$target")" || { fail_step "mkdir for $1"; return 1; }
    { printf '%s\n' "$(content_of "$1")" > "$target.rl-tmp" && chmod "$2" "$target.rl-tmp" && mv -f "$target.rl-tmp" "$target"; } \
        || { fail_step "write $1"; return 1; }
    say "wrote: $1"
}
file_matches() { [[ -f "$ROOT$1" ]] && [[ "$(cat "$ROOT$1")" == "$(content_of "$1")" ]]; }
show_diff() {
    if [[ -f "$ROOT$1" ]]; then diff -u "$ROOT$1" <(content_of "$1") | sed 's/^/    /'
    else content_of "$1" | sed 's/^/    + /'; fi
}

# shellcheck source=rl-infra/guest/apply-resilience-network.sh
source "$SELF_DIR/apply-resilience-network.sh"

# ---- packages ---------------------------------------------------------------
pkg_installed() {
    [[ -n "$ROOT" ]] && { [[ -e "$ROOT/var/lib/rl-fake-pkg/$1" ]]; return; }
    [[ "$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null)" == "install ok installed" ]]
}
MISSING=()
for p in "${PACKAGES[@]}"; do pkg_installed "$p" || MISSING+=("$p"); done
if (( ${#MISSING[@]} )); then
    CHANGES=$((CHANGES + 1)); ACT+="packages "
    # NEEDRESTART_SUSPEND: Ubuntu 24.04's needrestart auto-restarts services
    # after apt in noninteractive mode — it must never bounce docker here.
    sys apt-get update -q && sys env NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive \
        apt-get install -y --no-install-recommends "${MISSING[@]}"
else
    say "ok: packages present (${PACKAGES[*]})"
fi

# ---- files + state ------------------------------------------------------------
for entry in "${FILES[@]}"; do
    IFS='|' read -r path mode group <<<"$entry"
    [[ "$group" == "network" ]] && continue   # handled by network_step
    if file_matches "$path"; then
        if [[ "$ACT" != *" $group "* ]] && ! state_ok "$group"; then
            CHANGES=$((CHANGES + 1)); ACT+="$group "
            say "PENDING: $path is in place but '$group' is not live — re-running its activation"
        else
            say "ok: $path unchanged"
        fi
        continue
    fi
    CHANGES=$((CHANGES + 1)); ACT+="$group "
    if (( DRY_RUN )); then say "would write: $path (mode $mode)"; show_diff "$path"; continue; fi
    write_file "$path" "$mode"
done

# sysstat keeps 28 days of sar files (was 7) — edit in place, not owned by us.
SYSSTAT="$ROOT/etc/sysstat/sysstat"
if [[ -f "$SYSSTAT" ]] && ! grep -q '^HISTORY=28$' "$SYSSTAT"; then
    CHANGES=$((CHANGES + 1))
    if (( DRY_RUN )); then say "would set HISTORY=28 in /etc/sysstat/sysstat"
    elif sed -i.rl-bak 's/^HISTORY=.*/HISTORY=28/' "$SYSSTAT"; then say "set HISTORY=28 in /etc/sysstat/sysstat"
    else fail_step "sysstat HISTORY edit"; fi
fi

# qemu-guest-agent is Proxmox's recovery channel. Judged by runtime state, not
# by "package just installed", so a failed start or an installed-but-inactive
# agent is retried on every run and a still-inactive one is a FAILED step.
# Start only: the unit is static (udev pulls it in once the virtio port exists).
guest_agent_step() {
    live || return 0
    if systemctl is-active --quiet qemu-guest-agent.service 2>/dev/null; then
        say "ok: qemu-guest-agent active"; return 0
    fi
    CHANGES=$((CHANGES + 1))
    if (( DRY_RUN )); then say "would start qemu-guest-agent.service (inactive)"; return 0; fi
    say "PENDING: qemu-guest-agent is installed but not active — starting it"
    sys systemctl start qemu-guest-agent.service || return 0
    systemctl is-active --quiet qemu-guest-agent.service 2>/dev/null || fail_step \
        "qemu-guest-agent.service still inactive after start (VM 'agent' option on? virtio port present?)"
}

# ---- follow-up actions, only for groups that changed or are not live ----------
has() { [[ "$ACT" == *" $1 "* ]]; }
if has zram || has oom || has watchdog || has journald || has earlyoom; then sys systemctl daemon-reload; fi
# Only ever START zram0: restarting it swapoffs a possibly full device under
# memory pressure. A changed size on an active zram0 waits for the next boot.
if has zram; then
    if live && swapon --show=NAME --noheadings 2>/dev/null | grep -q zram0; then
        say "zram0 already active — the new zram-generator.conf applies at the next boot"
    else sys systemctl start systemd-zram-setup@zram0.service; fi
fi
has sysctl && sys sysctl -p /etc/sysctl.d/99-rl-resilience.conf
if has packages || has earlyoom; then sys systemctl enable earlyoom.service && sys systemctl restart earlyoom.service; fi
guest_agent_step
if has oom; then
    # No restart: OOMScoreAdjust takes effect at the next start, so lower the
    # running main PIDs now. Never raise a score that is already lower.
    for u in "${OOM_UNITS[@]}"; do
        if (( DRY_RUN || NO_SYSTEM )); then say "would lower oom_score_adj to -900 on $u.service MainPID"; continue; fi
        pid="$(main_pid "$u")" || continue
        cur="$(cat "$ROOT/proc/$pid/oom_score_adj" 2>/dev/null || echo 0)"
        if (( cur > -900 )); then
            if echo -900 > "$ROOT/proc/$pid/oom_score_adj"; then say "oom_score_adj $cur -> -900 on $u.service (pid $pid)"
            else fail_step "set oom_score_adj on $u.service (pid $pid)"; fi
        fi
    done
fi
if has journald; then
    sys mkdir -p "$ROOT/var/log/journal" && sys systemd-tmpfiles --create --prefix /var/log/journal \
        && sys systemctl restart systemd-journald.service
fi
has watchdog && sys systemctl enable --now rl-net-watchdog.timer
network_step

# ---- self-check: print the real state so the output is evidence -------------
if live && (( ! DRY_RUN )); then
    say "state: swap=[$(swapon --show=NAME --noheadings 2>/dev/null | tr '\n' ' ')] swappiness=$(sysctl -n vm.swappiness 2>/dev/null)"
    say "state: earlyoom=$(systemctl is-active earlyoom.service 2>/dev/null) watchdog-timer=$(systemctl is-active rl-net-watchdog.timer 2>/dev/null)"
    say "state: eth0 networkd: $(grep -hsE '^(KeepConfiguration|CriticalConnection)=' "$ROOT"/run/systemd/network/*eth0*.network | tr '\n' ' ')"
fi

if (( ${#FAILED_STEPS[@]} )); then
    say "FAILED ${#FAILED_STEPS[@]} step(s):"
    for s in "${FAILED_STEPS[@]}"; do say "  - $s"; done
    say "fix the cause and re-run — completed steps are detected by state and skipped"
    exit 1
fi
if (( CHANGES == 0 && DEFERRED == 0 )); then say "nothing to do — already applied"
elif (( DRY_RUN )); then say "dry run: $CHANGES change(s) pending, nothing written"
else say "applied $CHANGES change(s)"; fi
(( DEFERRED )) && exit 3
exit 0
