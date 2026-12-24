#!/usr/bin/env bash
# ROK-2400 — the guest has zram swap, so every runner service in
# rl-infra/docker-compose.yml must set memswap_limit == mem_limit; otherwise
# Docker lets a runner swap as much again as its 6 GiB cap.
set -uo pipefail
CURRENT_TEST_FILE="rl-infra-runner-memswap.test.sh"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if ! python3 -c 'import yaml' 2>/dev/null; then
    echo "SKIP [$CURRENT_TEST_FILE] python3 yaml module not available"; exit 0
fi
OUT="$(python3 - "$REPO_ROOT/rl-infra/docker-compose.yml" <<'PY'
import sys, yaml
svcs = yaml.safe_load(open(sys.argv[1]))["services"]
runners = {n: s for n, s in svcs.items() if (s.get("labels") or {}).get("rl.role") == "runner"}
print(f"runners={len(runners)}")
for n, s in sorted(runners.items()):
    print(f"{n} mem_limit={s.get('mem_limit')} memswap_limit={s.get('memswap_limit')}")
PY
)"
PASS=0; FAIL=0
check() { if [[ "$2" == "$3" ]]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); echo "FAIL [$CURRENT_TEST_FILE] $1"; echo "  expected: $3"; echo "  actual:   $2"; fi; }
N="$(sed -n 's/^runners=//p' <<<"$OUT")"
check "compose has runner services" "$([[ "${N:-0}" -ge 1 ]] && echo yes || echo no)" "yes"
while read -r name ml ms; do
    [[ "$name" == runners=* ]] && continue
    check "$name memswap_limit equals mem_limit" "${ms#memswap_limit=}" "${ml#mem_limit=}"
done <<<"$OUT"
echo "$CURRENT_TEST_FILE: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
