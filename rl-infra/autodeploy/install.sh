#!/usr/bin/env bash
# One-time (and re-runnable) root installer for the rl-infra autodeploy.
#
#   sudo bash /srv/rl-infra/autodeploy/install.sh            # install / update
#   sudo bash /srv/rl-infra/autodeploy/install.sh --no-run   # skip the first cycle
#   sudo bash /srv/rl-infra/autodeploy/install.sh --uninstall
#
# Idempotent: re-running changes only what differs and says so per line.
# Installs the deployer root-owned under /usr/local/libexec so a merged change
# to rl-infra/autodeploy/** cannot rewrite it — `rl_status.autodeploy
# .deployer_outdated: true` means "re-run this". Never touches .env values,
# never prints a secret. Uninstall keeps state/autodeploy and the staging clone.
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${RL_INFRA_ROOT:-$(dirname "$SRC_DIR")}"
STATE="${RL_STATE_DIR:-$ROOT/state}"
LIBEXEC="${RL_AUTODEPLOY_LIBEXEC:-/usr/local/libexec/rl-infra-autodeploy}"
UNIT_DIR="${RL_AUTODEPLOY_UNIT_DIR:-/etc/systemd/system}"
STAGING="${RL_AUTODEPLOY_SRC:-/srv/rl-infra-src}"
SYSTEMCTL="${RL_AUTODEPLOY_SYSTEMCTL:-systemctl}"
RUN_USER="${RL_AUTODEPLOY_USER:-rl}"
FLEET_GROUP="${RL_AUTODEPLOY_GROUP:-rl-fleet}"
NO_CHOWN="${RL_AUTODEPLOY_NO_CHOWN:-0}"   # tests only: skip chown + the root check
UNITS="rl-infra-autodeploy.service rl-infra-autodeploy.timer rl-infra-autodeploy.path"
AD_DIR="$STATE/autodeploy"
# Outside state/locks (bind-mounted rw into runners — review M1); the dir is
# 0755 so only rl can create/unlink/replace the lock file (rl-agent reads it).
LOCK="$STATE/deploy-lock/infra-deploy.lock"

MODE=install RUN_CYCLE=1
for arg in "$@"; do
    case "$arg" in
        --uninstall) MODE=uninstall ;;
        --no-run) RUN_CYCLE=0 ;;
        -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
        *) echo "install.sh: unknown argument: $arg" >&2; exit 2 ;;
    esac
done
if [[ "$NO_CHOWN" != 1 && "$(id -u)" -ne 0 ]]; then
    echo "install.sh: run as root (sudo bash $0)" >&2; exit 1
fi

say() { printf '  %-10s %s\n' "$1" "$2"; }
own() { [[ "$NO_CHOWN" == 1 ]] || chown "$1" "$2"; }
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }

UNITS_CHANGED=0
put_file() { # <src> <dest> <mode> <owner>
    if [[ -f "$2" ]] && cmp -s "$1" "$2"; then say unchanged "$2"
    else
        cp "$1" "$2.tmp.$$" && chmod "$3" "$2.tmp.$$" && own "$4" "$2.tmp.$$" && mv -f "$2.tmp.$$" "$2"
        say installed "$2"
        [[ "$2" == "$UNIT_DIR"/* ]] && UNITS_CHANGED=1
    fi
    return 0
}
ensure_dir() { # <dir> <mode> <owner>
    if [[ -d "$1" ]]; then say exists "$1"; else mkdir -p "$1"; say created "$1"; fi
    chmod "$2" "$1"; own "$3" "$1"
}

do_install() {
    echo "rl-infra autodeploy: install (source $SRC_DIR)"
    ensure_dir "$LIBEXEC" 0755 root:root
    put_file "$SRC_DIR/autodeploy.sh" "$LIBEXEC/autodeploy.sh" 0755 root:root
    put_file "$SRC_DIR/lib.sh" "$LIBEXEC/lib.sh" 0644 root:root
    mkdir -p "$UNIT_DIR"
    for u in $UNITS; do put_file "$SRC_DIR/systemd/$u" "$UNIT_DIR/$u" 0644 root:root; done
    # 3775: group members may create (request) but never delete or rename
    # rl's files (paused, failed-shas, status.json) — review m2.
    ensure_dir "$AD_DIR" 3775 "$RUN_USER:$FLEET_GROUP"
    # Never re-owns state/locks (ensure-runner-dirs owns it — review m1).
    ensure_dir "$(dirname "$LOCK")" 0755 "$RUN_USER:$FLEET_GROUP"
    if [[ -e "$LOCK" ]]; then say exists "$LOCK"; else : > "$LOCK"; say created "$LOCK"; fi
    chmod 0644 "$LOCK"; own "$RUN_USER:$FLEET_GROUP" "$LOCK"
    # ad::fetch inits the clone itself; it only needs a directory rl owns.
    ensure_dir "$STAGING" 0755 "$RUN_USER:"

    local hash prev
    # Same files, same order as orchestrator/bin/_autodeploy_status.sh's
    # autodeploy::deployer_files (units included — Codex P2).
    hash="$(cat "$SRC_DIR/autodeploy.sh" "$SRC_DIR/lib.sh" "$SRC_DIR/systemd/rl-infra-autodeploy.service" \
        "$SRC_DIR/systemd/rl-infra-autodeploy.timer" "$SRC_DIR/systemd/rl-infra-autodeploy.path" | sha256)"
    prev="$(jq -r '.deployer_sha256 // ""' "$AD_DIR/installed.json" 2>/dev/null || true)"
    if [[ "$prev" == "$hash" ]]; then say unchanged "$AD_DIR/installed.json"
    else
        jq -n --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg h "$hash" --arg l "$LIBEXEC" \
            '{installed_at: $at, deployer_sha256: $h, libexec: $l}' > "$AD_DIR/installed.json"
        chmod 0644 "$AD_DIR/installed.json"; own "$RUN_USER:$FLEET_GROUP" "$AD_DIR/installed.json"
        say wrote "$AD_DIR/installed.json"
    fi

    if (( UNITS_CHANGED )); then "$SYSTEMCTL" daemon-reload; say ran "systemctl daemon-reload"; fi
    "$SYSTEMCTL" enable --now rl-infra-autodeploy.timer rl-infra-autodeploy.path
    say ran "systemctl enable --now rl-infra-autodeploy.timer rl-infra-autodeploy.path"

    if (( RUN_CYCLE )); then
        echo "rl-infra autodeploy: running one cycle now (may take a few minutes if it deploys)"
        "$SYSTEMCTL" start rl-infra-autodeploy.service \
            || echo "  first cycle exited non-zero — see: journalctl -u rl-infra-autodeploy -n 50"
        jq . "$AD_DIR/status.json" 2>/dev/null || echo "  (no status.json yet)"
    fi
    echo "done. Pause: touch $AD_DIR/paused   Check now: date > $AD_DIR/request"
}

do_uninstall() {
    echo "rl-infra autodeploy: uninstall"
    "$SYSTEMCTL" disable --now rl-infra-autodeploy.timer rl-infra-autodeploy.path || true
    "$SYSTEMCTL" stop rl-infra-autodeploy.service || true
    say ran "systemctl disable --now (timer, path) + stop (service)"
    local removed=0 u
    for u in $UNITS; do
        if [[ -e "$UNIT_DIR/$u" ]]; then rm -f "$UNIT_DIR/$u"; say removed "$UNIT_DIR/$u"; removed=1
        else say absent "$UNIT_DIR/$u"; fi
    done
    if (( removed )); then "$SYSTEMCTL" daemon-reload; say ran "systemctl daemon-reload"; fi
    if [[ -d "$LIBEXEC" ]]; then rm -rf "$LIBEXEC"; say removed "$LIBEXEC"; else say absent "$LIBEXEC"; fi
    if [[ -e "$AD_DIR/installed.json" ]]; then rm -f "$AD_DIR/installed.json"; say removed "$AD_DIR/installed.json"; fi
    say kept "$AD_DIR (status, failed-shas) and $STAGING"
    echo "done. Manual deploys: ./rl-infra/deploy.sh from the laptop."
}

if [[ "$MODE" == uninstall ]]; then do_uninstall; else do_install; fi
