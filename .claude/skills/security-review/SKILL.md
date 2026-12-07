---
name: security-review
description: "Security review via Codex CLI — pending branch changes against main; or, with --plan, a Codex review of an approved spec before any code. Replaces Anthropic's built-in security-review."
argument-hint: "[--against <branch>] [--path <subpath>] | --plan <spec path>"
---

# Security Review (Codex-driven)

Runs `codex review` against the current branch with a security-focused prompt. Different model than Claude = different blind spots; for security work that's a feature, not a bug.

This file shadows Anthropic's built-in `/security-review` skill at the project level.

---

## When to use

- Before pushing a branch that touches `auth`, `users`, `admin`, `api/src/security/**`, `api/src/encryption/**`, anything handling sessions/tokens/keys, or `Dockerfile*` / `nginx/**`.
- After landing a third-party dependency that surfaces in request handling.
- Operator-triggered ad-hoc security audit.

**Codex policy (operator 2026-10-22, supersedes "run until clean"):** Codex runs **once, on the final candidate**. Intermediate fix rounds get an Opus `devedup-rl:reviewer` pass on the delta only. Cap at **~3 review rounds**, then ask the operator instead of looping.

If the diff doesn't touch any sensitive area, you don't need this — `/code-review` or the Codex pass in `/build` step-4b is enough.

---

## Prerequisites

```bash
which codex >/dev/null 2>&1 || { echo "codex CLI not found — install via OpenAI Codex subscription"; exit 1; }
git rev-parse --abbrev-ref HEAD | grep -qv '^main$' || { echo "Refusing to security-review main branch"; exit 1; }
```

---

## Plan mode: `--plan <spec path>` (ROK-2302)

A Codex review of an **approved spec before any implementation lane**, run only when the story passes the size rule and a trigger in `/lead` §4 step 3b. Steps 1–4 below (the code review) are unchanged and do not apply. The Lead runs it as a background Bash job (`run_in_background`) — no Sonnet wrapper — and only one Codex runs at a time. Shape verified with codex-cli 0.163.0:

```bash
SPEC="<absolute path to planning-artifacts/specs/ROK-XXXX.md>"
WT="<absolute path to the story worktree>"   # Codex reads today's code here
OUT="/Users/sdodge/Documents/Projects/Raid-Ledger/planning-artifacts/story-notes/<dir>/CODEX-PLAN-ROK-XXXX.md"
PROMPT="PLAN REVIEW, not a code review. Read the approved spec at $SPEC and the code it plans to change. Do NOT run tests, builds or installs, and do not modify files. Find what would ship a bug if the plan were built as written: missed callers/readers of changed tables, events, notification types or helpers outside the planned diff; Discord thread/post lifecycle edges; interleavings (claim-then-send, locks, timers, grace jobs, state machines); wrong premises about how the code works today; rule/doc fallout (CI shards, CLAUDE.md lists, manifests, guards). Output ONLY a findings block, one per line: P1|P2|P3 — <title> — <file:line> — <why> — <suggested plan change> (P1/P2 only for things that would ship a bug), then a last line: VERDICT: plan OK | VERDICT: plan needs changes."
codex exec -C "$WT" -c sandbox_mode="read-only" -c approval_policy="never" -o "$OUT" "$PROMPT" </dev/null
```

`-o` writes only Codex's last message, so `$OUT` holds just the findings block (stdin closed or `codex exec` can hang). The 20-minute cap and the "codex unavailable" rule from Step 2 apply. Every P1/P2 is folded into the spec's `## Plan-review findings` section, or rejected there with a one-line reason, before any lane spawns.

---

## Step 1: Determine scope

Default: review the entire branch diff against `main`. Override:

- `--against <branch>` — review against a different base (e.g. a feature branch)
- `--path <subpath>` — narrow to one path (e.g. `api/src/auth/**`)

```bash
BASE="${ARG_AGAINST:-main}"
PATH_FILTER="${ARG_PATH:-}"

git fetch origin "$BASE"
git diff "origin/$BASE..HEAD" --stat | tail -1
```

---

## Step 2: Run Codex with the security prompt

```bash
SHA=$(git rev-parse --short HEAD)
OUTPUT="planning-artifacts/security-review-${SHA}.md"
mkdir -p planning-artifacts

# codex CLI limitation: `--base <BRANCH>` is mutually exclusive with ANY
# positional [PROMPT] arg, INCLUDING `-` (stdin sentinel). So custom-prompt
# branch reviews aren't possible today — file an upstream FR if this bites
# again. For now we run codex with its default review prompt against the base
# branch; the diff-driven output still surfaces the security signals we care
# about (auth, injection, secrets, crypto, infra) because codex's default
# review pass covers them. Skip the SECURITY_PROMPT below for now; it's
# retained for reference + for the day codex supports `--prompt-file` or
# similar.
# ROK-1468 (2026-09-02): review in a READ-ONLY sandbox with no approvals.
# Codex verifies its own findings by running jest/vitest in the worktree,
# which saturated the operator's laptop RAM alongside the dev agents. The
# suites already run on the fleet; the review's value is the diff read.
# `codex review` has no `-s` flag, so the sandbox is set via `-c` overrides.
# Cycle 19 (2026-09-03): HARD 20-MINUTE CAP. A read-only review ran 52 minutes
# with zero output and had to be killed by hand, stalling a ship gate. macOS
# ships no `timeout(1)`, so the cap is a background watchdog. If codex produces
# no findings within the cap, record the review as **"codex unavailable"** — that
# is a MINOR in the gate table, never a blocker. Do not re-run it hoping it
# finishes; the devedup reviewer pass is the gate that must pass.
CODEX_CAP_SECONDS="${CODEX_CAP_SECONDS:-1200}"
codex review --base "$BASE" \
  -c 'sandbox_mode="read-only"' \
  -c 'approval_policy="never"' >"$OUTPUT" 2>&1 &
CODEX_PID=$!
( sleep "$CODEX_CAP_SECONDS"; kill -TERM "$CODEX_PID" 2>/dev/null ) &
CODEX_WATCHDOG=$!
wait "$CODEX_PID"; CODEX_STATUS=$?
kill "$CODEX_WATCHDOG" 2>/dev/null; wait "$CODEX_WATCHDOG" 2>/dev/null
if [ "$CODEX_STATUS" -ne 0 ] && [ ! -s "$OUTPUT" ]; then
  echo "codex unavailable — no output within ${CODEX_CAP_SECONDS}s cap (exit $CODEX_STATUS)"
fi
cat "$OUTPUT"
```

**Reporting rule.** The gate table gets one of exactly three Codex outcomes:
`findings` (list them), `clean` (ran to completion, nothing found), or
`codex unavailable` (hit the cap or exited with no output). Never leave the row
blank and never block a ship on `codex unavailable`. A build, tsc or test
failure Codex hit while self-verifying (for example `unknown option '--noEmit'`
or `Cannot find name 'it'`) is not a branch finding — the repo gate is
`./scripts/validate-ci.sh`; report only Codex's review findings.

---

## Reference: ideal Raid-Ledger security prompt (currently unwired)

When/if codex CLI grows a `--prompt-file <path>` or similar non-positional way to inject a custom prompt alongside `--base`, swap the bash above for the prompt below. Until then, codex's default review covers most of these dimensions anyway.

```text
Security-focused review of this Raid-Ledger PR. Focus exclusively on:

1. Authentication & authorization
   - Missing auth guards on new routes/controllers
   - Role/permission checks bypassed or weakened
   - JWT / session token handling regressions
   - Admin-only endpoints accidentally exposed
2. Input validation & injection
   - Zod schemas missing or weakened on new boundaries
   - SQL injection risk in raw db.execute(sql``) blocks
   - XSS risk in React components rendering user-supplied HTML
   - Path traversal in file operations
   - Unvalidated redirects
3. Secrets & credentials
   - Hardcoded secrets, API keys, JWT signing keys
   - Logged credentials, tokens leaked into stdout
   - Environment variables echoed in logs or error messages
4. Cryptography & encryption
   - Weak hashing (md5, sha1) for security purposes
   - Insecure random sources for tokens/IDs
   - Hand-rolled crypto instead of project's encryption module
5. Dependency / supply chain
   - New deps added with unusual install scripts
   - Pinned versions vs floats on security-critical deps
6. Discord bot specific
   - User input from Discord rendered without escaping
   - Bot token / webhook URL exposure
   - Command handlers without permission checks
7. Infrastructure (if Dockerfile/nginx/supervisor changed)
   - Privilege escalation paths
   - Exposed ports / services
   - Default credentials in compose files

Skip style nits, naming preferences, doc gaps, performance, code-organization.

For each finding output:
- Severity: CRITICAL | HIGH | MEDIUM | LOW
- File:Line
- One-line description
- Suggested fix or mitigation

Final line MUST be one of: VERDICT: SAFE TO MERGE, VERDICT: SAFE WITH FIXES, or VERDICT: BLOCK MERGE.
```

---

## Step 3: Read the verdict

```bash
tail -1 "$OUTPUT"
```

- **`VERDICT: SAFE TO MERGE`** — no security blockers. Proceed.
- **`VERDICT: SAFE WITH FIXES`** — operator-eyes pass on the findings; if comfortable, fix and re-run.
- **`VERDICT: BLOCK MERGE`** — present each CRITICAL/HIGH finding to the operator. Do NOT merge until either fixed or operator explicitly accepts the risk in writing.

---

## Step 4: Capture in PR (if applicable)

If a PR is open for the branch:

```bash
gh pr view --json number -q '.number' | xargs -I {} gh pr comment {} -F "$OUTPUT"
```

So the security pass is part of the PR's audit trail, not just a local file.

---

## When Codex misbehaves

If Codex output is empty / malformed / errored:

1. Re-run once. Most issues are transient (rate limits, network).
2. If it fails twice, fall back to running `/code-review` with a security focus prompt — it'll be slower and lower-fidelity but better than nothing.
3. Never skip security review on auth/admin changes just because the tooling failed. Operator calls the shot.

---

## Why Codex over Claude here

Codex catches a different distribution of security issues than Claude — different training data, different scoring. For security work specifically, you want diversity of opinion. The cost is ~30-90s of wall time and one Codex call against your $20 monthly subscription. Cheap insurance.
