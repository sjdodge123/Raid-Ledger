#!/usr/bin/env bash
# ROK-2423 — changed-files detection with no usable HEAD, and E2E_SPECS under
# --only-e2e never pulling in the Discord smoke tier.
#
# The bug: on a fleet runner the .git is scaffolded by `git init` + fetch
# (tools/mcp-rl-fleet/src/tools/runner-git.ts). When that fetch fails, HEAD is
# unborn and the index is empty, so detect_scope's
# `git ls-files --others --exclude-standard` lists EVERY file as changed,
# discord_smoke_relevant flips true, and an
# `rl_validate_ci({args:["--only-e2e"], e2e_specs:[…]})` run went on to the
# Discord smoke tier (task 4154f7b8bd9e) after its named spec passed.
#
# The runner state is reproduced faithfully: GIT_DIR points at a fresh
# `git init` (unborn HEAD, empty index) with GIT_WORK_TREE = this checkout.
#
# Contract asserted here:
#   N1 no HEAD + --only-e2e + E2E_SPECS → only the named Playwright spec runs;
#      the Discord row is SKIPPED with its reason; the no-HEAD line is logged.
#   N2 no HEAD + --only-e2e (no E2E_SPECS) → unchanged: every path counts as
#      changed, so the auto-scoped Discord smoke still runs (safe widening).
#   N3 --only-e2e --with-e2e + E2E_SPECS on a normal checkout → unchanged: the
#      explicit force still runs the Discord smoke.
#   N4 normal checkout (resolvable HEAD) where the Discord tier is in scope for
#      a REAL reason (an untracked api/src/discord-bot/ probe file, removed on
#      exit): plain --only-e2e + E2E_SPECS SKIPs the Discord row and never runs
#      it; the same scope without E2E_SPECS, or with --with-e2e, still runs it.
#      N1 alone cannot catch a regression on bash 3.2 (macOS): there the old
#      script read the no-HEAD file list as "no match" (SIGPIPE under
#      pipefail), so "Discord never runs" held for the wrong reason. N4's list
#      is small, so it catches the bug on every platform.
#
# Dry-run harness: npm/npx/docker/curl are stubbed (argv recorded to temp
# files) and git passes through to the real binary except `fetch`.

set -uo pipefail

CURRENT_TEST_FILE="validate-ci-no-head-scope.test.sh"
TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$TEST_DIR/../.." && pwd)"
VALIDATE_CI_PATH="$REPO_ROOT/scripts/validate-ci.sh"
REAL_GIT="$(command -v git)"
ENV_URL="https://slot-3.gamernight.net"
SPEC="scripts/smoke/activity-timeline.smoke.spec.ts"

TEST_PASS_COUNT=0
TEST_FAIL_COUNT=0
TEST_FAIL_NAMES=()
CURRENT_TEST_NAME=""

pass() { TEST_PASS_COUNT=$((TEST_PASS_COUNT + 1)); }
fail() {
    TEST_FAIL_COUNT=$((TEST_FAIL_COUNT + 1))
    TEST_FAIL_NAMES+=("$CURRENT_TEST_NAME: $1")
    echo "FAIL [$CURRENT_TEST_FILE::$CURRENT_TEST_NAME] $1"
}
assert_out_matches() {
    if grep -E -q -e "$1" <<<"$INVOKE_OUT"; then pass; else
        fail "$2: output did not match '$1'"
    fi
}
assert_out_absent() {
    if grep -E -q -e "$1" <<<"$INVOKE_OUT"; then fail "$2: output must NOT match '$1'"; else pass; fi
}
assert_file_matches() {
    if grep -E -q -e "$1" "$2"; then pass; else fail "$3: '$1' not in $(tr '\n' '|' <"$2")"; fi
}
assert_file_absent() {
    if grep -E -q -e "$1" "$2"; then fail "$3: '$1' must NOT appear ($(tr '\n' '|' <"$2"))"; else pass; fi
}
assert_rc() {
    if [ "$INVOKE_RC" -eq "$1" ]; then pass; else
        fail "$2: expected exit $1, got $INVOKE_RC ($(tail -3 <<<"$INVOKE_OUT" | tr '\n' '|'))"
    fi
}

make_stub_bin() {
    local d
    d=$(mktemp -d -t rl-nohead-stub.XXXXXX)
    printf '#!/usr/bin/env bash\n[[ "$1" == exec && "$*" == *"redis-cli ping"* ]] && echo PONG\nexit 0\n' >"$d/docker"
    printf '#!/usr/bin/env bash\necho "$*" >>"$STUB_NPM_ARGV_FILE"\nexit 0\n' >"$d/npm"
    printf '#!/usr/bin/env bash\necho "$*" >>"$STUB_NPX_ARGV_FILE"\nexit 0\n' >"$d/npx"
    printf '#!/usr/bin/env bash\n[[ "$*" == *"/health"* ]] && echo %s\nexit 0\n' "'{\"status\":\"ok\"}'" >"$d/curl"
    printf '#!/usr/bin/env bash\n[[ "${1:-}" == fetch ]] && exit 0\nexec "$REAL_GIT" "$@"\n' >"$d/git"
    chmod +x "$d"/*
    echo "$d"
}

stub_bin=$(make_stub_bin)
npx_argv_file=$(mktemp -t rl-nohead-npx.XXXXXX)
npm_argv_file=$(mktemp -t rl-nohead-npm.XXXXXX)
perf_log=$(mktemp -t rl-nohead-perf.XXXXXX)
# The runner's state: a fresh `git init` — unborn HEAD, empty index.
empty_git=$(mktemp -d -t rl-nohead-git.XXXXXX)
"$REAL_GIT" init -q "$empty_git/w"
# N4's probe: an untracked file under a Discord-smoke trigger path.
DISCORD_PROBE="$REPO_ROOT/api/src/discord-bot/rok2423-scope-probe.test-only.ts"
trap 'rm -rf "$stub_bin" "$npx_argv_file" "$npm_argv_file" "$perf_log" "${perf_log}.errors" "$empty_git" "$DISCORD_PROBE"' EXIT

INVOKE_OUT=""
INVOKE_RC=0
RUNNER_ENV_UNSET=(-u RL_SLOT -u RL_SLOT_DISCORD_CLIENT_ID -u RL_DISCORD_LOCK_ALWAYS -u RL_TASK_ID
    -u RL_TEST_REDIS_CNAME -u RL_WORKSPACE_ROOT -u RL_VALIDATE_CI_DRY -u E2E_SCOPE
    -u SMOKE_CHANNEL_SET -u RL_GATE_DISCORD -u RL_GATE_E2E -u GIT_DIR -u GIT_WORK_TREE)

# invoke <no-head 0|1> <E2E_SPECS or ""> <validate-ci args...>
invoke() {
    local no_head="$1" specs="$2"; shift 2
    local git_env=()
    if [ "$no_head" = 1 ]; then
        git_env=(GIT_DIR="$empty_git/w/.git" GIT_WORK_TREE="$REPO_ROOT")
    fi
    : >"$npx_argv_file"; : >"$npm_argv_file"
    INVOKE_RC=0
    INVOKE_OUT=$(
        cd "$REPO_ROOT" && env "${RUNNER_ENV_UNSET[@]}" \
        PATH="$stub_bin:$PATH" REAL_GIT="$REAL_GIT" \
        RL_TARGET=local RL_TARGET_DISPATCHED=1 BASE_URL="$ENV_URL" \
        TEST_BOT_TOKEN=fake-token TEST_GUILD_ID=fake-guild \
        PERF_LOG_LOCAL="$perf_log" E2E_SPECS="$specs" \
        STUB_NPX_ARGV_FILE="$npx_argv_file" STUB_NPM_ARGV_FILE="$npm_argv_file" \
        RL_DISCORD_LOCK_DIR=/nonexistent-lock-dir RL_DEPS_RUNNER_ROOT=/nonexistent-runner-root \
        ${git_env[@]+"${git_env[@]}"} bash "$VALIDATE_CI_PATH" "$@" 2>&1
    ) || INVOKE_RC=$?
    INVOKE_OUT=$(sed $'s/\033\\[[0-9;]*m//g' <<<"$INVOKE_OUT")
}

PW_ROW='^Playwright \(desktop \+ mobile[^)]*\) +'
DC_ROW='^Discord smoke \(companion bot\) +'

CURRENT_TEST_NAME="N0: the harness really has no HEAD"
if GIT_DIR="$empty_git/w/.git" GIT_WORK_TREE="$REPO_ROOT" "$REAL_GIT" rev-parse --verify -q HEAD >/dev/null 2>&1; then
    fail "GIT_DIR=<fresh init> must leave HEAD unresolvable"
else pass; fi

CURRENT_TEST_NAME="N1: no HEAD + --only-e2e + E2E_SPECS runs only the named spec, never the Discord tier"
invoke 1 "$SPEC" --only-e2e
assert_rc 0 "--only-e2e + E2E_SPECS with no HEAD"
assert_out_matches 'No usable HEAD — changed files unknown' "the no-HEAD fallback is logged"
assert_out_matches "${PW_ROW}PASS$" "the named Playwright spec runs and PASSes"
assert_file_matches "playwright test .*${SPEC}" "$npx_argv_file" "Playwright is given exactly the named spec"
assert_out_matches "${DC_ROW}SKIPPED — E2E_SPECS narrows --only-e2e" "Discord row SKIPPED with its reason"
assert_file_absent 'run smoke' "$npm_argv_file" "the Discord smoke never runs"

CURRENT_TEST_NAME="N2: no HEAD + --only-e2e without E2E_SPECS still widens (unchanged)"
invoke 1 "" --only-e2e
assert_rc 0 "--only-e2e with no HEAD"
assert_out_matches 'Discord-smoke-relevant changes: yes' "every path counts as changed"
assert_file_matches 'run smoke' "$npm_argv_file" "the auto-scoped Discord smoke still runs"
assert_out_matches "${DC_ROW}PASS$" "Discord row PASS"

CURRENT_TEST_NAME="N3: --with-e2e + E2E_SPECS on a normal checkout still forces the Discord tier (unchanged)"
invoke 0 "$SPEC" --only-e2e --with-e2e
assert_rc 0 "--only-e2e --with-e2e + E2E_SPECS"
assert_out_absent 'No usable HEAD' "a normal checkout never takes the no-HEAD fallback"
assert_file_matches "playwright test .*${SPEC}" "$npx_argv_file" "Playwright runs the named spec"
assert_file_matches 'run smoke' "$npm_argv_file" "--with-e2e still forces the Discord smoke"
assert_out_matches "${DC_ROW}PASS$" "Discord row PASS"

# N4 — the Discord tier is in scope for a real reason on a normal checkout.
# Inside a fleet runner /workspace is a one-way Mutagen mirror: an untracked
# probe written there is deleted by the next sync, so N4 is only testable
# off-runner (same guard as validate-ci-integration-shards.test.sh).
if [ -d /workspace ]; then
    echo "SKIP [N4] /workspace exists (fleet runner) — the untracked probe does not survive Mutagen sync."
else
echo '// ROK-2423 test probe — created and removed by validate-ci-no-head-scope.test.sh' >"$DISCORD_PROBE"

CURRENT_TEST_NAME="N4a: Discord in scope + --only-e2e + E2E_SPECS skips the Discord tier"
invoke 0 "$SPEC" --only-e2e
assert_rc 0 "--only-e2e + E2E_SPECS with a Discord-relevant diff"
assert_out_absent 'No usable HEAD' "a normal checkout never takes the no-HEAD fallback"
assert_out_matches 'Discord-smoke-relevant changes: yes' "the probe puts the Discord tier in scope"
assert_file_matches "playwright test .*${SPEC}" "$npx_argv_file" "Playwright runs the named spec"
assert_out_matches "${DC_ROW}SKIPPED — E2E_SPECS narrows --only-e2e" "Discord row SKIPPED with its reason"
assert_file_absent 'run smoke' "$npm_argv_file" "the Discord smoke never runs"

CURRENT_TEST_NAME="N4b: Discord in scope + --only-e2e without E2E_SPECS still runs the Discord tier"
invoke 0 "" --only-e2e
assert_rc 0 "--only-e2e with a Discord-relevant diff"
assert_out_matches 'Discord-smoke-relevant changes: yes' "the probe puts the Discord tier in scope"
assert_file_matches 'run smoke' "$npm_argv_file" "the diff-gated Discord smoke runs"
assert_out_matches "${DC_ROW}PASS$" "Discord row PASS"

CURRENT_TEST_NAME="N4c: Discord in scope + --only-e2e --with-e2e + E2E_SPECS still runs the Discord tier"
invoke 0 "$SPEC" --only-e2e --with-e2e
assert_rc 0 "--only-e2e --with-e2e + E2E_SPECS with a Discord-relevant diff"
assert_file_matches 'run smoke' "$npm_argv_file" "--with-e2e forces the Discord smoke"
assert_out_matches "${DC_ROW}PASS$" "Discord row PASS"

rm -f "$DISCORD_PROBE"
fi

echo "$CURRENT_TEST_FILE: $TEST_PASS_COUNT passed, $TEST_FAIL_COUNT failed"
if [ "$TEST_FAIL_COUNT" -gt 0 ]; then
    printf '  - %s\n' "${TEST_FAIL_NAMES[@]}"
    exit 1
fi
exit 0
