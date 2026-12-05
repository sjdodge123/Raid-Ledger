#!/usr/bin/env bash
# rl-infra autodeploy part 2 — install.sh against a temp root with a stubbed
# systemctl: first install, idempotent re-run, one changed unit, first-cycle
# run, uninstall (twice), argument/root guards. Portable to macOS bash 3.2.
set -uo pipefail

CURRENT_TEST_FILE="rl-infra-autodeploy-install.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
SRC="$REPO_ROOT/rl-infra/autodeploy"
INSTALL="$SRC/install.sh"

PASS=0; FAIL=0
check() { # check <label> <actual> <expected>
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}

TMP="$(mktemp -d "${TMPDIR:-/tmp}/rl-ad-install.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/shims" "$TMP/root/state"
cat > "$TMP/shims/systemctl" <<'SH'
#!/usr/bin/env bash
echo "$*" >> "$AD_TEST_TMP/systemctl.log"
exit 0
SH
chmod +x "$TMP/shims/systemctl"
export AD_TEST_TMP="$TMP" RL_INFRA_ROOT="$TMP/root" RL_STATE_DIR="$TMP/root/state" \
    RL_AUTODEPLOY_LIBEXEC="$TMP/libexec" RL_AUTODEPLOY_UNIT_DIR="$TMP/units" \
    RL_AUTODEPLOY_SRC="$TMP/src" RL_AUTODEPLOY_SYSTEMCTL="$TMP/shims/systemctl" \
    RL_AUTODEPLOY_NO_CHOWN=1
UNITS="rl-infra-autodeploy.service rl-infra-autodeploy.timer rl-infra-autodeploy.path"
run() { : > "$TMP/systemctl.log"; OUT="$(bash "$INSTALL" "$@" 2>&1)"; RC=$?; }
count() { printf '%s\n' "$OUT" | grep -c "$1"; }

# 1. first install
run --no-run
check "first install: exit 0" "$RC" 0
check "first install: autodeploy.sh copied" "$(cmp -s "$SRC/autodeploy.sh" "$TMP/libexec/autodeploy.sh" && echo same)" same
check "first install: lib.sh copied" "$(cmp -s "$SRC/lib.sh" "$TMP/libexec/lib.sh" && echo same)" same
check "first install: autodeploy.sh executable" "$([[ -x "$TMP/libexec/autodeploy.sh" ]] && echo yes)" yes
for u in $UNITS; do
    check "first install: $u installed" "$(cmp -s "$SRC/systemd/$u" "$TMP/units/$u" && echo same)" same
done
check "first install: lock file" "$([[ -f "$TMP/root/state/deploy-lock/infra-deploy.lock" ]] && echo yes)" yes
check "first install: state/locks untouched (runner-mounted)" "$([[ -e "$TMP/root/state/locks" ]] && echo touched)" ""
check "first install: state/autodeploy dir" "$([[ -d "$TMP/root/state/autodeploy" ]] && echo yes)" yes
check "first install: staging dir" "$([[ -d "$TMP/src" ]] && echo yes)" yes
check "first install: daemon-reload" "$(grep -cx 'daemon-reload' "$TMP/systemctl.log")" 1
check "first install: enables timer + path" "$(grep -cx 'enable --now rl-infra-autodeploy.timer rl-infra-autodeploy.path' "$TMP/systemctl.log")" 1
check "first install: --no-run starts nothing" "$(grep -c '^start' "$TMP/systemctl.log")" 0
# shellcheck disable=SC1091
source "$REPO_ROOT/rl-infra/orchestrator/bin/_autodeploy_status.sh"
check "installed.json hash == status helper's deployer hash" \
    "$(jq -r .deployer_sha256 "$TMP/root/state/autodeploy/installed.json")" "$(autodeploy::deployer_sha256 "$SRC")"
check "first install: prints what it did" "$(count '^  installed ')" 5

# 2. idempotent re-run
run --no-run
check "re-run: exit 0" "$RC" 0
check "re-run: nothing re-installed" "$(count '^  installed ')" 0
check "re-run: 6 unchanged lines (2 libexec + 3 units + installed.json)" "$(count '^  unchanged ')" 6
check "re-run: no daemon-reload" "$(grep -c 'daemon-reload' "$TMP/systemctl.log")" 0
check "re-run: enable still asserted" "$(grep -c '^enable --now' "$TMP/systemctl.log")" 1

# 3. one drifted unit → only it is rewritten, daemon-reload once
echo "# drift" >> "$TMP/units/rl-infra-autodeploy.timer"
run --no-run
check "drift: only the timer reinstalled" "$(printf '%s\n' "$OUT" | grep '^  installed ' | awk '{print $2}')" "$TMP/units/rl-infra-autodeploy.timer"
check "drift: daemon-reload" "$(grep -cx 'daemon-reload' "$TMP/systemctl.log")" 1

# 4. first cycle (default) starts the service and prints status.json
echo '{"state":"up_to_date"}' > "$TMP/root/state/autodeploy/status.json"
run
check "run: starts the service" "$(grep -cx 'start rl-infra-autodeploy.service' "$TMP/systemctl.log")" 1
check "run: prints status" "$(count '"up_to_date"')" 1

# 5. guards
run --bogus
check "unknown arg: exit 2" "$RC" 2
if [[ "$(id -u)" -ne 0 ]]; then
    OUT="$(RL_AUTODEPLOY_NO_CHOWN=0 bash "$INSTALL" --no-run 2>&1)"; RC=$?
    check "non-root: refused" "$RC" 1
fi

# 6. uninstall (twice)
run --uninstall
check "uninstall: exit 0" "$RC" 0
check "uninstall: units gone" "$(find "$TMP/units" -type f | wc -l | tr -d ' ')" 0
check "uninstall: libexec gone" "$([[ -e "$TMP/libexec" ]] && echo present || echo gone)" gone
check "uninstall: installed.json gone" "$([[ -e "$TMP/root/state/autodeploy/installed.json" ]] && echo present || echo gone)" gone
check "uninstall: state kept" "$([[ -f "$TMP/root/state/autodeploy/status.json" ]] && echo kept)" kept
check "uninstall: disables timer + path" "$(grep -cx 'disable --now rl-infra-autodeploy.timer rl-infra-autodeploy.path' "$TMP/systemctl.log")" 1
check "uninstall: daemon-reload" "$(grep -cx 'daemon-reload' "$TMP/systemctl.log")" 1
run --uninstall
check "uninstall again: exit 0" "$RC" 0
check "uninstall again: no daemon-reload" "$(grep -c 'daemon-reload' "$TMP/systemctl.log")" 0

# 7. unit hygiene: runs as rl, hardened, timer cadence per design
SVC="$SRC/systemd/rl-infra-autodeploy.service"
for k in 'User=rl' 'NoNewPrivileges=yes' 'ProtectSystem=strict' 'PrivateTmp=yes' \
         'ExecStart=/usr/local/libexec/rl-infra-autodeploy/autodeploy.sh'; do
    check "service has $k" "$(grep -cx "$k" "$SVC")" 1
done
check "timer every 10 min" "$(grep -cx 'OnUnitActiveSec=10min' "$SRC/systemd/rl-infra-autodeploy.timer")" 1

echo "rl-infra-autodeploy-install: $PASS pass, $FAIL fail"
[[ $FAIL -eq 0 ]]
