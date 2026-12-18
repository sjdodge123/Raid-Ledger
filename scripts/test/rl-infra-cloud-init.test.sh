#!/usr/bin/env bash
# ROK-2400 — rl-infra/proxmox/cloud-init.yaml parses as YAML, keeps the
# #cloud-config header, installs the resilience packages, and its write_files
# match what rl-infra/guest/apply-resilience.sh writes on a live VM (drift
# guard: a fresh VM and a patched VM must end up identical).
set -uo pipefail

CURRENT_TEST_FILE="rl-infra-cloud-init.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
CLOUD_INIT="$REPO_ROOT/rl-infra/proxmox/cloud-init.yaml"
APPLY="$REPO_ROOT/rl-infra/guest/apply-resilience.sh"

PASS=0; FAIL=0; FAILED=()
check() { # check <label> <actual> <expected>
    if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else
        FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL [$CURRENT_TEST_FILE] $1"
        echo "  expected: $3"; echo "  actual:   $2"
    fi
}

if ! python3 -c 'import yaml' 2>/dev/null; then
    echo "SKIP [$CURRENT_TEST_FILE] python3 yaml module not available"; exit 0
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
check "first line is #cloud-config" "$(head -n1 "$CLOUD_INIT")" "#cloud-config"

# Parse + dump each write_files entry under $TMP/ci (content, mode).
python3 - "$CLOUD_INIT" "$TMP/ci" > "$TMP/py.out" 2>&1 <<'PY'
import os, sys, yaml
doc = yaml.safe_load(open(sys.argv[1]))
assert isinstance(doc, dict), "top level is not a mapping"
out = sys.argv[2]
for f in doc.get("write_files", []):
    p = out + f["path"]
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as fh:
        fh.write(f.get("content", ""))
    os.chmod(p, int(str(f.get("permissions", "0644")), 8))
print("packages=" + ",".join(str(x) for x in doc.get("packages", [])))
print("runcmd=" + str(len(doc.get("runcmd", []))))
PY
RC=$?
check "parses with yaml.safe_load" "$RC" "0"
[[ $RC -ne 0 ]] && cat "$TMP/py.out"
PKGS="$(grep '^packages=' "$TMP/py.out")"
for p in systemd-zram-generator earlyoom qemu-guest-agent sysstat; do
    check "packages include $p" "$([[ ",${PKGS#packages=}," == *",$p,"* ]] && echo yes || echo no)" "yes"
done
check "earlyoom swap gate always met in cloud-init (-s 100,100)" "$(grep -cE -- 'EARLYOOM_ARGS=.*[ "]-s 100,100 ' "$CLOUD_INIT")" "1"
check "runcmd enables the watchdog timer" "$(grep -c 'systemctl enable --now rl-net-watchdog.timer' "$CLOUD_INIT")" "1"

# Drift guard: every file apply-resilience writes is in write_files, verbatim.
RL_TASKS_DIR="$TMP/none" bash "$APPLY" --root "$TMP/ar" >/dev/null
while IFS= read -r f; do
    rel="${f#"$TMP/ar"}"
    check "write_files has $rel verbatim" \
        "$(cmp -s "$f" "$TMP/ci$rel" && echo same || echo "drift/missing")" "same"
    check "write_files mode of $rel" \
        "$(stat -c %a "$TMP/ci$rel" 2>/dev/null || stat -f %Lp "$TMP/ci$rel")" \
        "$(stat -c %a "$f" 2>/dev/null || stat -f %Lp "$f")"
done < <(find "$TMP/ar" -type f | sort)

echo "$CURRENT_TEST_FILE: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
