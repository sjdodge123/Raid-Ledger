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
# Idempotent: a second run reports "nothing to do" and touches nothing.
# It never restarts docker or containerd (their OOM protection is applied to
# the running PID instead), and it only touches networking (the eth0 netplan
# override → `networkctl reload` + `reconfigure eth0`) when no fleet task is
# running and no admission hold is active, unless --force. A deferred network
# step stays pending: re-run when the fleet is idle.
#
# Flags:
#   --dry-run   print what would change; write nothing, run nothing
#   --force     apply the network step even while fleet tasks are running
#   --root DIR  write under DIR instead of / (tests); implies no system commands
# Env (tests): RL_TASKS_DIR, RL_ADMISSION_FILE, RL_APPLY_NO_SYSTEM=1
set -uo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DRY_RUN=0; FORCE=0; ROOT=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) DRY_RUN=1; shift ;;
        --force) FORCE=1; shift ;;
        --root) ROOT="${2:?--root needs a dir}"; shift 2 ;;
        -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
        *) echo "apply-resilience: unknown arg: $1" >&2; exit 2 ;;
    esac
done
NO_SYSTEM="${RL_APPLY_NO_SYSTEM:-0}"
[[ -n "$ROOT" ]] && NO_SYSTEM=1
RL_TASKS_DIR="${RL_TASKS_DIR:-/srv/rl-infra/state/tasks}"
RL_ADMISSION_FILE="${RL_ADMISSION_FILE:-/srv/rl-infra/state/admission.json}"
PACKAGES=(systemd-zram-generator earlyoom qemu-guest-agent)

if (( ! DRY_RUN && ! NO_SYSTEM )) && [[ "$(id -u)" != "0" ]]; then
    echo "apply-resilience: run with sudo (or --dry-run)" >&2; exit 2
fi

CHANGES=0; DEFERRED=0; CHANGED_GROUPS=" "
say() { echo "apply-resilience: $*"; }
sys() { # run a system command, or print it in dry-run / test mode
    if (( DRY_RUN )); then say "would run: $*"; return 0; fi
    if (( NO_SYSTEM )); then say "skip (no-system): $*"; return 0; fi
    say "run: $*"; "$@" || say "WARN: '$*' exited $?"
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
# No quotes or `$` here: systemd splits $EARLYOOM_ARGS on spaces verbatim.
EARLYOOM_ARGS="-m 6,3 -s 15,5 -r 3600 --prefer ^(node|jest|vitest|eslint|tsc|playwright|chrome|chromium|npm|npx) --avoid ^(sshd|dockerd|containerd|systemd|postgres|traefik|mutagen|earlyoom)"
X
    ;;
    /etc/systemd/system/ssh.service.d/50-rl-oom-protect.conf) oom_dropin 128M ;;
    /etc/systemd/system/docker.service.d/50-rl-oom-protect.conf) oom_dropin 256M ;;
    /etc/systemd/system/containerd.service.d/50-rl-oom-protect.conf) oom_dropin 256M ;;
    /etc/systemd/system/systemd-networkd.service.d/50-rl-oom-protect.conf) oom_dropin 64M ;;
    /etc/netplan/90-rl-eth0-resilience.yaml) cat <<'X'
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
oom_dropin() { cat <<X
# ROK-2400 — the fleet control plane must survive memory pressure: never the
# OOM killer's pick, and its pages are never the reclaim target.
[Service]
OOMScoreAdjust=-900
MemoryMin=$1
X
}

# path|mode|group — group decides the follow-up action
FILES=(
    "/etc/systemd/zram-generator.conf|0644|zram"
    "/etc/sysctl.d/99-rl-resilience.conf|0644|sysctl"
    "/etc/default/earlyoom|0644|earlyoom"
    "/etc/systemd/system/ssh.service.d/50-rl-oom-protect.conf|0644|oom"
    "/etc/systemd/system/docker.service.d/50-rl-oom-protect.conf|0644|oom"
    "/etc/systemd/system/containerd.service.d/50-rl-oom-protect.conf|0644|oom"
    "/etc/systemd/system/systemd-networkd.service.d/50-rl-oom-protect.conf|0644|oom"
    "/etc/systemd/journald.conf.d/50-rl-retention.conf|0644|journald"
    "/usr/local/sbin/rl-net-watchdog|0755|watchdog"
    "/etc/systemd/system/rl-net-watchdog.service|0644|watchdog"
    "/etc/systemd/system/rl-net-watchdog.timer|0644|watchdog"
    "/etc/netplan/90-rl-eth0-resilience.yaml|0600|network"
)

# ---- fleet busy check (same sources the orchestrator uses) ------------------
fleet_busy() { # prints a reason when tasks run or admission holds are active
    local n=0 h=0 f
    if ! command -v jq >/dev/null 2>&1; then echo "jq missing, cannot read the task ledger"; return; fi
    if [[ -d "$RL_TASKS_DIR" ]]; then
        for f in "$RL_TASKS_DIR"/*.json; do
            [[ -e "$f" ]] || continue
            [[ "$(jq -r '.status // empty' "$f" 2>/dev/null)" == "running" ]] && n=$((n + 1))
        done
    fi
    if [[ -s "$RL_ADMISSION_FILE" ]]; then
        h="$(jq -r '((.heavy_running // []) + (.heavy_waiting // [])) | length' "$RL_ADMISSION_FILE" 2>/dev/null || echo 0)"
    fi
    (( n > 0 || h > 0 )) && echo "$n running fleet task(s), $h admission hold(s)"
}

# ---- packages ---------------------------------------------------------------
pkg_installed() {
    (( NO_SYSTEM )) && [[ -n "$ROOT" ]] && { [[ -e "$ROOT/var/lib/rl-fake-pkg/$1" ]]; return; }
    [[ "$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null)" == "install ok installed" ]]
}
MISSING=()
for p in "${PACKAGES[@]}"; do pkg_installed "$p" || MISSING+=("$p"); done
if (( ${#MISSING[@]} )); then
    CHANGES=$((CHANGES + 1)); CHANGED_GROUPS+="packages "
    # NEEDRESTART_SUSPEND: Ubuntu 24.04's needrestart auto-restarts services
    # after apt in noninteractive mode — it must never bounce docker here.
    sys env NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive \
        apt-get install -y --no-install-recommends "${MISSING[@]}"
else
    say "ok: packages present (${PACKAGES[*]})"
fi

# ---- files ------------------------------------------------------------------
BUSY="$(fleet_busy)"
for entry in "${FILES[@]}"; do
    IFS='|' read -r path mode group <<<"$entry"
    target="$ROOT$path"
    want="$(content_of "$path")"
    if [[ -f "$target" ]] && [[ "$(cat "$target")" == "$want" ]]; then
        say "ok: $path unchanged"; continue
    fi
    if [[ "$group" == "network" && -n "$BUSY" && $FORCE -eq 0 ]]; then
        DEFERRED=1
        say "DEFERRED: $path (touches eth0) — $BUSY; re-run when idle or pass --force"
        continue
    fi
    CHANGES=$((CHANGES + 1)); CHANGED_GROUPS+="$group "
    if (( DRY_RUN )); then
        say "would write: $path (mode $mode)"
        [[ -f "$target" ]] && diff -u "$target" <(printf '%s\n' "$want") | sed 's/^/    /'
        continue
    fi
    mkdir -p "$(dirname "$target")"
    printf '%s\n' "$want" > "$target.rl-tmp" && chmod "$mode" "$target.rl-tmp" && mv -f "$target.rl-tmp" "$target"
    say "wrote: $path"
done

# sysstat keeps 28 days of sar files (was 7) — edit in place, not owned by us.
SYSSTAT="$ROOT/etc/sysstat/sysstat"
if [[ -f "$SYSSTAT" ]] && ! grep -q '^HISTORY=28$' "$SYSSTAT"; then
    CHANGES=$((CHANGES + 1))
    if (( DRY_RUN )); then say "would set HISTORY=28 in /etc/sysstat/sysstat"
    else sed -i.rl-bak 's/^HISTORY=.*/HISTORY=28/' "$SYSSTAT"; say "set HISTORY=28 in /etc/sysstat/sysstat"; fi
fi

# ---- follow-up actions, only for what changed ---------------------------------
has() { [[ "$CHANGED_GROUPS" == *" $1 "* ]]; }
if has zram || has oom || has watchdog || has journald; then sys systemctl daemon-reload; fi
if has packages || has zram; then sys systemctl start systemd-zram-setup@zram0.service; fi
has sysctl && sys sysctl -p /etc/sysctl.d/99-rl-resilience.conf
if has packages || has earlyoom; then sys systemctl enable earlyoom.service; sys systemctl restart earlyoom.service; fi
has packages && sys systemctl start qemu-guest-agent.service
if has oom; then
    # No restart: OOMScoreAdjust takes effect at the next start, so protect the
    # running main PIDs now. MemoryMin is applied by the daemon-reload above.
    for u in ssh docker containerd systemd-networkd; do
        if (( DRY_RUN || NO_SYSTEM )); then say "would set oom_score_adj=-900 on $u.service MainPID"; continue; fi
        pid="$(systemctl show -p MainPID --value "$u.service" 2>/dev/null)"
        [[ "$pid" =~ ^[1-9][0-9]*$ ]] && echo -900 > "/proc/$pid/oom_score_adj" && say "oom_score_adj=-900 on $u.service (pid $pid)"
    done
fi
if has journald; then
    sys mkdir -p /var/log/journal
    sys systemd-tmpfiles --create --prefix /var/log/journal
    sys systemctl restart systemd-journald.service
fi
has watchdog && sys systemctl enable --now rl-net-watchdog.timer
if has network; then
    sys netplan generate
    sys networkctl reload
    sys networkctl reconfigure eth0
fi

if (( CHANGES == 0 && DEFERRED == 0 )); then say "nothing to do — already applied"
elif (( DRY_RUN )); then say "dry run: $CHANGES change(s) pending, nothing written"
else say "applied $CHANGES change(s)"; fi
(( DEFERRED )) && exit 3
exit 0
