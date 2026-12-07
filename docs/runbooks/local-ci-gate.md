# Local CI gate — reference

> Extracted from `CLAUDE.md` on 2026-09-18 to keep the always-loaded project
> instructions small. **The rules still live in CLAUDE.md** ("## Testing" →
> "Local CI — lite gate by default", "Smoke Test Verification"). This file is
> the reference you consult once you already know the rule exists: the CI job
> mapping, the conditional-step path lists, the flag inventory, and the
> failure-triage checklists. Not independent — do not add rules here.

## GitHub CI job → local equivalent

| GitHub CI Job | Local Equivalent | Script |
|---------------|------------------|--------|
| Build | `npm run build` (all workspaces) | `validate-ci.sh` |
| Bundle size budget (`lint` job, after Build web) | `node scripts/check-bundle-size.mjs` — gzip budget per web chunk; runs in `--static` and `--full`. Reading the table, raising a budget, `npm run analyze -w web`: [bundle-budget.md](bundle-budget.md) | `validate-ci.sh` |
| TypeScript | `npx tsc --noEmit` (api, web app + node + specs, smoke specs) | `validate-ci.sh` |
| Lint | `npm run lint` (api + web) | `validate-ci.sh` |
| Unit tests | `npm run test:cov -w api`, `vitest run --coverage` (web) | `validate-ci.sh` |
| Integration tests | `npm run test:integration -w api` | `validate-ci.sh` |
| Migration validation | Postgres container + programmatic migrator (`run-migrations-with-sentry.ts`) | `validate-migrations.sh` (conditional) |
| Container startup | Build + start allinone image, health checks | `validate-ci.sh` (conditional) |
| Playwright (desktop + mobile) | `npx playwright test $(bash scripts/smoke/scope-specs.sh)` — the local/fleet run is SCOPED to the touched surfaces (ROK-1565); its summary row reads `Playwright (desktop + mobile, scoped: N specs)`. GitHub still runs the full suite. | `validate-ci.sh` (conditional + env-gated) |
| Discord smoke (companion bot) | `cd tools/test-bot && npm run smoke` | `validate-ci.sh` (conditional + env-gated) |

## Conditional steps — what triggers each expensive job

`validate-ci.sh` auto-scopes based on `git diff` against `origin/main` and the local dev env state:

- **Migrations:** run iff `drizzle/migrations/**` changed.
- **Container startup:** run iff `Dockerfile*`, `nginx/**`, or `docker-entrypoint*` changed.
- **Playwright:** run iff diff touches `web/**`, `api/src/auth/**`, `api/src/admin/demo-test*`, `playwright.config.*`, or `scripts/smoke/**` AND `:3000/health` + `:5173` both answer. SKIPPED otherwise (with a clear reason in the summary).
- **Discord smoke:** run iff diff touches `api/src/discord-bot/**`, `api/src/notifications/**`, `api/src/events/signups*`, `api/src/events/event-lifecycle*`, `api/src/lineups/standalone-poll/**`, `api/src/lineups/scheduling/**`, `api/src/guilds/forum/discord/**`, `api/src/admin/demo-test*`, `tools/test-bot/src/smoke/**`, or `tools/test-bot/src/helpers/polling.ts` AND env is up.
  - **Fleet runs match GitHub CI's smoke settings (ROK-1689).** Inside a fleet runner (`/workspace` bind-mount or `RL_TARGET=remote` — the same signal as the Redis sidecar and the slot channel set), `run_discord_smoke` reads `SMOKE_CONCURRENCY`, `SMOKE_RETRY_COUNT`, `SMOKE_TIMEOUT_MS`, `DISCORD_API_TIMEOUT_MS` and `SMOKE_SKIP_VOICE_JOIN` from `.github/workflows/discord-smoke.yml`'s job `env:` at run time and prints one `Discord smoke CI parity: …` line. A value you export first wins; an unreadable workflow or missing key is a yellow warning, not a failure. Laptop runs keep the test-bot defaults (concurrency 5, 0 retries, 60s, real voice joins). `DISCORD_API_TIMEOUT_MS` is read by the **API**, not the companion bot, so the runner-shell export can't reach it; `rl-infra/orchestrator/bin/env-spin` sets `-e DISCORD_API_TIMEOUT_MS=15000` on the env's API container instead (the spec pins it to the workflow's value). That takes effect on envs spun after the next rl-infra deploy. Because a CI-parity run holds `/state-locks/discord.lock` much longer, a sibling slot now waits up to 45 min for it (was 10). One gap remains: CI runs one process per `SMOKE_CATEGORY` (embed, flow, dm, command, voice) while the fleet runs one unfiltered `npm run smoke`. **Proof run:** fleet task `050a2d64afba` (HEAD `645c0d9de`, before the env-spin change) → Discord smoke 124/126 passed; the 2 failures (ROK-1084 AI Chat poll timeout 8000ms; ROK-1253 `POST /lineups → 404 Unknown user id(s)`) are documented fleet-only pre-existing failures. Fleet gates before ROK-1689 showed 14–19 failures. GitHub comparison: run `36172718366` on main `f6d192187` (green).
  - **Fleet creds come from the VM (ROK-2280).** Only an `rl_validate_ci` task that includes the Discord tier (`--only-e2e` / `--with-e2e` / `--fleet` / a full run) gets `TEST_BOT_TOKEN` / `TEST_GUILD_ID`, from `RL_TEST_BOT_TOKEN` + `RL_DISCORD_TEST_GUILD_ID` in `/srv/rl-infra/.env`. `rl validate-ci` (the operator CLI), a `/push` / `validate-ci.sh` `RL_TARGET=remote` self-dispatch and `rl_run_on_runner` never get them. Two SKIP rows: a Discord-tier task missing a VM key reads `Fleet runner: companion-bot credentials come from the VM — set <keys> in /srv/rl-infra/.env`; any other runner run reads `Fleet runner: companion-bot credentials are forwarded only into an rl_validate_ci task that includes the Discord tier …` — run the tier with `rl_validate_ci`, don't touch the VM. No `tools/test-bot/.env` copy is needed for a fleet gate.

## Gate / e2e flags

- `--scoped`: **lightest pre-push gate — the default for a single-workspace diff (operator ruling 2026-10-22).** `--scoped` (2026-10-22) builds, typechecks and lints only what the diff touches (`scripts/scoped-gate-plan.mjs`: `api/**` → api, `web/**` → web, `scripts/smoke/**`/`playwright.config.*` → the smoke tsconfig only, `tools/<x>/**` → that tool, `scripts/bundle-budget.config.mjs`/`check-bundle-size.mjs` → web, other `scripts/**` and `.github/workflows/**` → shell parse + `scripts/*.spec.mjs` + the `scripts/test/run-all.sh` harnesses (CI's `scripts-tests` entry point), `docs/**`/`planning-artifacts/**`/`.claude/**`/`*.md` → nothing), runs at fleet weight `light` (`--static` is `medium`), and refuses (exit 2, naming `--static` or `--full`) on `packages/contract/**`, migrations, `package*.json`, `Dockerfile*`/`nginx/**`/`docker-entrypoint*`, root shared config, an unknown path, or an api+web diff. A PASS writes the sentinel with `gate_tier: scoped`. The rows are `Scoped plan (<targets>)`, `Build (scoped)`, `TypeScript (scoped)`, `Lint (scoped)` (a target-less row is SKIPPED), plus `Bundle size budget` for web and the shell-parse, node-spec and `Shell behaviour tests (scripts/test)` rows for `scripts/**`. It excludes every other tier flag (`--static`, `--fleet`, `--only-*`, `--with-e2e`, `--scope=`, `E2E_SPECS`).
- `--static`: **lite gate for cross-workspace diffs** — build + typecheck + lint + conditional migration/container only. Defers unit, integration, Playwright, and Discord smoke to GitHub CI. ~3–4 min.
- `--full` (or no flag): complete local suite — adds unit, integration, and auto-scoped e2e on top of `--static`. Use for migration/infra/deps/large changes and **breaking** contract changes; additive contract changes use `--static` + the story's new integration specs on the fleet (CLAUDE.md, operator ruling 2026-10-07).
- Default (auto, when running `--full`): e2e is diff + env gated. Backend-only branches pass through in seconds; UI/bot branches get the right coverage automatically.
- `--no-e2e`: run build/tsc/lint/unit/integration but skip Playwright + smoke (pre-deploy static checks where you'll run e2e separately).
- `--with-e2e`: force-run e2e even if the diff detector says no triggering files changed (paranoid pre-push, or shared-component changes the detector won't flag).
- `--only-e2e`: skip everything except the e2e steps (post-deploy gates where static checks already ran upstream).

**Env-down behavior:** in default/auto mode, missing env produces SKIPPED + a "run `deploy_dev.sh` first if you need e2e coverage" message. `--with-e2e` against a missing env fails fast.

## Backup integration tests

`api/src/backup/backup.integration.spec.ts` shells out to `pg_dump` / `pg_restore`, gated by `SKIP_BACKUP_INTEGRATION`:

- Locally: `validate-ci.sh` checks for `pg_dump` on PATH. If missing, it prints a yellow warning, sets `SKIP_BACKUP_INTEGRATION=1`, and the suite skips. Install `postgresql-client` (e.g. `brew install libpq` on macOS) to run them.
- In CI: pass `--ci` to `validate-ci.sh`. Missing `pg_dump` then hard-fails instead of skipping, so CI never silently misses these tests.

## The pre-push sentinel — how it actually works

The `git push` hook in `.claude/settings.json` runs `scripts/smoke/push-gate.sh`, which denies the push unless `/tmp/.playwright-verified-<surfacehash>` exists, is younger than 24h, and its body records `"gate_verified": true` (ROK-2205).

**The sentinel is keyed to the WEB SURFACE, not to HEAD (ROK-1566).** `scripts/smoke/surface-hash.sh` hashes the branch's diff (binary content included) against `origin/main` over `web/`, `scripts/smoke/`, `playwright.config.*`, `packages/contract/src/`, `api/src/auth/` and `api/src/admin/demo-test*` — the same set `validate-ci.sh` uses to trigger Playwright. So a follow-up commit touching only docs, unrelated api code or tests — and GitHub's identical-tree "merge main" rewrite of a remote branch — KEEPS a green gate, while any edit to those paths correctly invalidates it. A surface that cannot be computed (no git, unresolvable `origin/main`) DENIES — the gate never fails open. `nosurface` (the branch changes nothing Playwright exercises) is allowed outright.

`rl_validate_ci` records that hash alongside the synced worktree HEAD at dispatch, and when the task is observed TERMINAL the `mcp-rl-fleet` server writes the sentinel itself. Results carry `gate_verified` / `gate_sentinel` / `gate_tier` / `surface_hash`, with `playwright_verified` / `playwright_sentinel` kept as aliases.

**The sentinel requires `gate_verified` (ROK-2205).** On 2026-11-15 a `--full` gate reported every row PASS while the runner was synced to an old main commit, and the sentinel was written anyway. Now the MCP server writes NO sentinel (any tier) when the terminal status already says `gate_verified: false`, or when it reports a `synced_head` that is not the worktree HEAD recorded at dispatch (or its `expected_head`) — the reply carries `gate_verified: false` plus a `gate_error` naming why (`tools/mcp-rl-fleet/src/gate-verified.ts`). Every sentinel it writes records `"gate_verified": true` in its JSON body, and `push-gate.sh` refuses any sentinel that does not — so sentinels written before ROK-2205 (empty body or `{}`) **fail closed**. The fix it names: re-run the gate and read the terminal result with `rl_task_status log_tail_bytes:3000` on a run that reports `gate_verified: true`; a local `/push` Playwright PASS writes `{"gate_verified":true}` to the file instead of an empty `touch`. `rl_validate_ci` runs the stale-build sync guard (`sync-guard.ts`, the one `rl_env_deploy` uses) on the claimed slot before dispatch and records its verdict next to the task's sha (`gate-sync.ts`); a guard that could not confirm `/workspace` matches the worktree HEAD (or confirmed a different HEAD) means that run never earns a sentinel, and the dispatch reply says so up front (`sync_verified: false` + `sync_warning`) so you can `rl_force_resync` and re-dispatch instead of waiting for a run that cannot count. **Rollout:** the hook comes from the checkout being pushed but the writer from the checkout the Claude session started in, so after this merges, pull main in the main checkout and restart every live Claude session; the hook's deny text names that fix when it sees a sentinel from an older server.

**A green fleet `--scoped` run is enough (2026-10-22):** terminal + `succeeded`, `Scoped plan` PASS, Build/TypeScript/Lint each PASS or SKIPPED with at least one PASS, and no `FAIL` row writes the sentinel with `gate_tier: scoped` (`tools/mcp-rl-fleet/src/gate-summary.ts::scopedGateGreen`). A `--scoped` run is never labelled `static`, and a run whose Build/TypeScript/Lint are all SKIPPED writes nothing. A docs-only branch has no web surface, so the hook allows it anyway — but a `scripts`-only plan that touches `scripts/smoke/*.sh` IS on the web surface, so its green shell-parse/node-spec rows do not unlock the push: run `--static` for that diff.

**A green fleet `--static` run is enough (ROK-1565):** terminal + `succeeded` with `Build`, `TypeScript` and `Lint` all PASS and **no `FAIL` row anywhere** writes the sentinel with `gate_tier: static`. A Playwright PASS writes it with `gate_tier: playwright`. A **FAILED** Playwright tier (or any other `FAIL` row) writes nothing. A **SKIPPED** one no longer blocks the sentinel — GitHub runs the full suite before the merge.

**`--fleet` skips the unchanged workspace's suites (ROK-1793).** It narrows only when EVERY changed path (committed diff against `origin/main` plus untracked, non-ignored files) is under `api/` or `web/`. Any other path runs every suite: api jest guards read `README.md`, `.env.example` and `rl-infra/**`, and `fleet-first-login-admin.prod-guard.spec.ts` scans every tracked file, so no path outside the two workspaces is provably inert. An api-only diff skips web vitest. A web-only diff skips the api integration suite and narrows api jest to the specs that read `web/` or scan every tracked file (found at run time: a spec naming a `'web/` path or calling `git ls-files`). A web diff under `web/src/components/admin/` or `web/src/pages/admin/` runs everything, because `discord-bot-permissions-literal.guard.spec.ts` scans those directories. A diff that crosses workspaces, or an empty diff, runs every suite. Each skip is its own summary row that says what ran, e.g. `Integration tests (api)  SKIPPED — web-only diff (--fleet scope): not run by this gate`. GitHub's `api` job does not fire on `web/**` either, so nothing else runs a skipped api suite on a web-only PR. `--full` and `--static` never scope this way.

**Integration shards can run two at a time (ROK-1793, opt-in).** The integration step runs `INTEGRATION_SHARDS` jest processes (default 4), serially by default. `INTEGRATION_PARALLEL=2` runs them in waves of two (1+2, then 3+4). On the fleet pass `--integration-parallel=2` instead (`rl_validate_ci` `args`): the runner does not inherit laptop env vars. Each parallel shard gets `INTEGRATION_PARALLEL_HEAP_MB` (default 2560, against 4096 serial, so two shards plus their parents stay under the runner's 6 GB) and its own Redis db index on the sidecar (`redis://rl-test-redis-…:6379/<shard>`). Each jest process already starts its own Postgres Testcontainer (the jest config's `globalSetup`), and BullMQ keys carry a per-process `test-<pid>-` prefix, so shards share no state. Values above 2 are capped at 2. A non-number falls back to serial. `CI=true` with `DATABASE_URL` set also forces serial, because then every shard would use the same database. A failed shard fails the tier and stops its still-running wave partner (SIGTERM to its process tree; its row in `Shard results` reads `STOPPED`). The next wave never starts, and the never-ran spec report still prints, including the stopped shard's specs. On bash ≥ 4.3 (the runner) `wait -n` catches whichever shard fails first; macOS bash 3.2 waits in shard order, so a later shard's failure is noticed only when the earlier one ends. Parallel output is prefixed `[shard i/N]`. The default stays 1 until a fleet run measures the 2560 MB heap. ROK-1268 saw OOMs at 3 GB under sustained runs, so raise `INTEGRATION_SHARDS` (e.g. 6) if a parallel shard OOMs.

**Integration shards can run two jest workers each (ROK-2206, opt-in, off by default).** `RL_INTEGRATION_WORKERS=N` (an integer ≥ 2; anything else = 1) makes each shard run N jest workers instead of one `--runInBand` process. Each worker gets its own Postgres DB: the jest `globalSetup` recreates and migrates `<base>_tpl`, then clones it per worker as `<base>_w1.._wN` (`CREATE DATABASE … TEMPLATE`); the base DB is never dropped, migrated or truncated in this mode. Knobs: `RL_INTEGRATION_HEAP_MB` (per-worker V8 heap; default 2048, GitHub CI 3072) and `RL_INTEGRATION_IDLE_MEMORY` (jest `workerIdleMemoryLimit`, default `1536MB` — a worker past it is recycled between files). On the fleet pass `--integration-workers=2` (`rl_validate_ci` `args`); it wins over `--integration-parallel=2`, which then falls back to serial shards with a message. The package script is `npm run test:integration:workers -w api`; `test:integration` is unchanged. GitHub CI reads `inputs.integration_workers` (Actions → CI → Run workflow, on `main`) or else the repo variable `RL_INTEGRATION_WORKERS`, else 1. **Rollback:** set the repo variable to `1` (or delete it) — no PR. The fleet default stays 1.

## Parallel fleet gate (ROK-1793 S2, opt-in)

`rl_validate_ci({fleet:true, parallel:true, base_url, against_env_slug, worktree_path})` splits one `--fleet` run across two runners. Off by default (`parallel` omitted = today's serial gate); the CLAUDE.md gate rule is unchanged until three measured runs hold the ≤30 min target.

**What runs where.** The parent task borrows one free slot and starts children:

| Child | Slot | Runs | Rows it owns |
|---|---|---|---|
| `a` | yours | `validate-ci.sh --fleet --no-e2e` with `RL_GATE_E2E=deferred` — build, tsc, lint, bundle, shell parse, unit, tools, contract, integration, migration, container | every row except the two below; its Playwright and Discord rows read `SKIPPED — phase 1, see child b` |
| `b` | borrowed | `RL_GATE_DISCORD=defer validate-ci.sh --only-e2e` — Playwright against the same env | Playwright; an in-scope Discord smoke is stamped `SKIPPED — deferred to phase 2` and the log gets `[parallel] discord-deferred` |
| `c` | yours, after `b` | `RL_GATE_DISCORD=only validate-ci.sh --only-e2e` — only when `b` printed the marker | Discord smoke (its Playwright row reads `SKIPPED — phase 2`) |

Discord smoke stays serial and runs last on your own slot: the bot identity and channel set belong to a slot, and the fleet holds one Discord lock (operator ruling). The borrowed slot is released as soon as `b` ends.

**No-queue rule.** A slot is borrowed only when it is unclaimed, its lease queue is empty and no laptop Mutagen session targets it. The parent never waits for one. If none is free the log says `[parallel] fallback: serial (no free slot)` (or `[parallel] fallback: serial (memory)` when the host cannot admit a heavy and a `medium` task together) and the ordinary serial gate runs; `parallel.mode` is then `serial_fallback`. A fallback is not a failure.

**Reading the result.** Poll the parent only. Its log relays each child's `[step-time]` + `<name>: <STATUS>` lines, then prints ONE merged `========== Summary ==========` whose notes name the child (`— child <id> slot <N>`); the pre-push sentinel reads that table as before. Terminal `rl_task_status` adds `children[]` (`task_id`, `role`, `slot`, `status`, `exit`) — to dig into a FAIL, `rl_task_logs` the child's `task_id`. A row a child owns but never printed is merged as `FAIL — missing from child <id>`. `fail_fast:true` cancels the sibling on the first child FAIL; cancelling the parent cancels every child.

The child modes are plain env vars, so they can be reproduced locally: an unknown value, `RL_GATE_DISCORD=only` without `--only-e2e`, or `RL_GATE_E2E=deferred` without `--no-e2e` exits 2. `validate-ci.sh` reads them once and unsets them, so nested runs (the `scripts/*.spec.mjs` specs) never inherit a child mode. Harness: `scripts/test/validate-ci-gate-discord.test.sh`.

## Scoping the Playwright tier

`rl_validate_ci({e2e_scope})` — `auto` (default) / `all` / `none` — forwards `E2E_SCOPE` to `validate-ci.sh`. Under `auto` it runs only the specs `scripts/smoke/scope-specs.sh` maps the branch diff to.

**Explicit spec list (ROK-1792) — the default fleet Playwright gate.** `rl_validate_ci({args:["--only-e2e"], e2e_specs:[…], against_env_slug, base_url})` forwards `e2e_specs` as `E2E_SPECS`; locally, `E2E_SPECS="scripts/smoke/a.smoke.spec.ts,scripts/smoke/b.smoke.spec.ts" BASE_URL=… ./scripts/validate-ci.sh --only-e2e` (space- or comma-separated). The tier then runs exactly those specs on desktop + mobile (never `--project`), bypasses the changed-files gate, and FAILs (not SKIPs) when the target env is down. Under `--only-e2e` it runs **only** those specs: the Discord smoke row reads `SKIPPED — E2E_SPECS narrows --only-e2e to the named Playwright specs` whatever the diff says (ROK-2423); add `--with-e2e` to force the Discord tier too. **No usable HEAD** (an unborn HEAD, e.g. a fleet runner whose `git init` + fetch scaffold failed) logs `No usable HEAD — changed files unknown` and counts every path as changed, so the diff-gated (auto) tiers widen; `--only-*`, `--no-e2e`, `--static` and `E2E_SPECS` still narrow, and `--scoped` refuses (exit 2). Harness: `scripts/test/validate-ci-no-head-scope.test.sh`.

**Large diffs on a normal checkout can turn on more tiers than before (ROK-2423).** The scope checks in `detect_scope` used to pipe the changed-file list into `grep -q` (`echo "$changed_files" | grep -q …`). Under `pipefail`, a very large list made `echo` die of SIGPIPE once `grep` had its match, and the check read as "no match", so migration, container, relay-hub, Playwright or Discord rows could be skipped by mistake. The checks now read the list from a here-string and are deterministic, so a big branch may run more tiers than it used to. That is the correct behaviour, not a regression.

Every path must be `scripts/smoke/<name>.spec.ts`, contain no `..`, and exist; the MCP tool caps the list at 20. A bad path, or pairing it with `e2e_scope` other than `auto`, `--static` or `--no-e2e`, is rejected at the MCP boundary (`error: invalid_e2e_specs`) and by the script (exit 2). The summary row reads `Playwright (desktop + mobile, explicit: N specs)` — same prefix, so a PASS writes the sentinel with `gate_tier: playwright`.

`none` skips the tier in every mode (including `--fleet`) except an explicit `--with-e2e`, and a Playwright FAIL no longer suppresses the Discord smoke row: the FAIL is recorded, Discord smoke still runs, and the gate exits 1.

`scope-specs.sh` maps `git diff --name-only origin/main...HEAD` to the matching `scripts/smoke/*.smoke.spec.ts` files (by page / component / route token) and prints them. It prints `ALL` — run the full suite — when the diff touches a shared surface: `web/src/components/layout/**`, `web/src/components/ui/**`, `web/src/index.css`, `web/src/App.tsx`, `web/src/routes*`, `playwright.config.*`, `scripts/smoke/base.ts`, `scripts/smoke/*helpers*`, or when it cannot map a changed file to any spec.

It prints `NONE` (ROK-1792) when every changed web file is known to be covered by no smoke spec — a `/dev/**` (DEMO_MODE wireframe) route, or a new `components/ui/**` file nothing imports yet. `validate-ci.sh` then **SKIPS** the tier with the row `Playwright (desktop + mobile, no specs in scope)  SKIPPED`; it never runs `npx playwright test NONE`. A SKIPPED row writes no `gate_tier: playwright` sentinel (only a PASS does); a green static run still writes the static one. An explicit `E2E_SPECS` list still runs that list, and `E2E_SCOPE=all` still runs the full suite. A failing or empty `scope-specs.sh`, and a mixed specs-plus-`ALL` output, still fall back to the full suite.

A scoped PASS is a valid pre-push result for the mapped surfaces; GitHub still blocks the merge on the full suite. Measured 2026-09-14, running the tier on a 5-line web fix cost 15–25 min queued behind two branches and found nothing GitHub's full suite would not have found ~45 min later — hence the "only when `scope-specs.sh` prints `ALL`, or the operator asks" rule in CLAUDE.md.

## If you DO run Playwright locally

1. Deploy locally (`./scripts/deploy_dev.sh --ci`), then run `./scripts/validate-ci.sh --only-e2e` (or `--with-e2e` to force it for a shared-component change the diff detector won't flag).
2. If the summary shows `Playwright: SKIPPED — Dev env not responding`, the env is down — bring it up and re-run.
3. If any test fails, fix it BEFORE pushing — do NOT use CI as a debugger.
4. Run BOTH projects (desktop + mobile). New components on shared pages (layout, nav, Games page) break selectors in OTHER test files.

## When smoke tests fail in CI — triage order

1. Check the ACTUAL error message — is it "element not found", "strict mode", or "timeout"?
2. "Element not found" = the selector is wrong or the UI differs in CI (missing data, unconfigured services).
3. "Strict mode" = selector matches 2+ elements (new DOM from your changes collided with existing selectors).
4. "Timeout" with a correct selector = CI runner is slow; increase timeout or add retry.
5. **NEVER re-run CI hoping it passes** — investigate the failure first.

## Waiting on PRs: `scripts/pr-watch.sh`

Once a PR is pushed with auto-merge on, the wait is ONE background script the Lead starts with `run_in_background` — never a watcher lane, never Lead polling turns (ROK-2309). It covers several PRs in one process and exits once, which wakes the Lead exactly once.

```
scripts/pr-watch.sh [--minutes N=60] [--interval S=60] [--stuck-minutes M=20] <pr>...
```

Each cycle it reads `gh pr view <n> --json number,state,mergeStateStatus,autoMergeRequest,statusCheckRollup` per PR. The first output line is why it stopped:

| First line | Exit | Meaning |
|---|---|---|
| `ALL MERGED` | 0 | every PR merged |
| `FAILED #n: <checks>` | 1 | a check concluded FAILURE / TIMED_OUT / ACTION_REQUIRED / STARTUP_FAILURE, or any unknown conclusion (named `check (X)`); CANCELLED, SKIPPED and NEUTRAL are ignored (a superseded run is cancelled on every push) |
| `CLOSED #n` | 1 | closed without merging |
| `STUCK #n: BEHIND\|DIRTY for >M min` | 1 | BEHIND or DIRTY with no checks running for M minutes (DIRTY never clears by itself) |
| `ERROR #n: <gh error>` | 1 | three consecutive failed reads of that PR (one blip is retried) |
| `TIMEOUT` | 2 | `--minutes` elapsed; usage errors exit 64 |

Then one line per PR (`#n STATE MERGE_STATE auto=true|false failing=<names|->`) and a UTC timestamp. **It only reports:** it never reruns CI, updates a branch or merges — triage the reason it prints (memory `feedback_babysit_prs_and_cleanup`). Spec: `node --test scripts/pr-watch.spec.mjs` (fake `gh` via `GH_BIN`).

## Moved from CLAUDE.md (ROK-2307)

> **Moved verbatim from `CLAUDE.md` on 2026-11-24 (ROK-2307)** to keep the always-loaded
> instructions small. CLAUDE.md keeps each rule's binding statement and points here; the text
> below is the full original rule, unchanged apart from heading levels. Change both together.

### Local CI — lite gate by default (STRICT)

**Pick the lightest tier that covers the diff (operator ruling 2026-10-22):** `--scoped` is the default pre-push gate for a **single-workspace** diff, `--static` for a **cross-workspace** one, `--full` unchanged (below). `--scoped` (2026-10-22) builds, typechecks and lints only what the diff touches (`scripts/scoped-gate-plan.mjs`: `api/**` → api, `web/**` → web, `scripts/smoke/**`/`playwright.config.*` → the smoke tsconfig only, `tools/<x>/**` → that tool, `scripts/bundle-budget.config.mjs`/`check-bundle-size.mjs` → web, other `scripts/**` and `.github/workflows/**` → shell parse + `scripts/*.spec.mjs` + the `scripts/test/run-all.sh` harnesses (CI's `scripts-tests` entry point), `docs/**`/`planning-artifacts/**`/`.claude/**`/`*.md` → nothing), runs at fleet weight `light` (`--static` is `medium`), and refuses (exit 2, naming `--static` or `--full`) on `packages/contract/**`, migrations, `package*.json`, `Dockerfile*`/`nginx/**`/`docker-entrypoint*`, root shared config, an unknown path, or an api+web diff. `--scoped` never replaces a tier it refuses — rerun with the one it names.

**`--static`** runs build + typecheck + lint plus conditional migration/container checks (~3–4 min) and **defers unit, integration, Playwright and Discord smoke to GitHub CI**, which runs them sharded + randomized on every PR. GitHub is the real gate — auto-merge-squash blocks the merge until it's green. A `--static` run showing `Unit/Integration/Playwright: DEFERRED` is the gate working as intended — do NOT treat deferred checks as a skipped step to "fix."

**Escalate to `--full`** (the complete local suite) only when:
- The diff touches `drizzle/migrations/**` or container/infra (`Dockerfile*`, `nginx/**`, `docker-entrypoint*`) — high blast radius.
- The diff touches `package.json` / `package-lock.json` (any workspace). GitHub's path filter treats dependency files as `code` (lint) but NOT `api`/`web`, so GitHub **skips unit + integration** for a deps-only change — `--static` would defer behavioral coverage to a job that never runs.
- It's a **breaking** `packages/contract/**` change (tightening, removing or renaming a field, or changing a schema that parses stored data) or a large cross-workspace refactor.
- The operator explicitly asks for a full local run.

**Additive contract changes run `--static` (operator ruling 2026-10-07)** — new schemas, new optional fields, new exports. GitHub's path filter maps `packages/contract/**` to the `api`, `web`, `contract` and `smoke_tests` jobs (`.github/workflows/ci.yml`), so unit, integration, the contract specs and Playwright all run before auto-merge; a local `--full` only moves discovery ~45 min earlier. Pair the `--static` gate with the story's own NEW integration spec(s) run alone on the fleet via `rl_run_on_runner` (~2–3 min; needs the Redis sidecar — memory `reference_rl_runner_no_redis`), because a wrong new spec is the most common miss. A breaking change stays `--full`: neither gate catches old stored JSON failing a tightened schema, so it needs the full local run plus a test that seeds old-shape data.

Skills (`/push`, `/build`, `/fix-batch`, `/bulk`) default to `--scoped`/`--static` (whichever the selector allows) and self-escalate on those signals. CI-job mapping, conditional-step path lists, the full flag inventory and the `SKIP_BACKUP_INTEGRATION` gating: `docs/runbooks/local-ci-gate.md`.

### Smoke Test Verification (STRICT)

**A green fleet run satisfies the pre-push gate (operator ruling 2026-09-12).** The `git push` hook denies the push unless a sentinel keyed to the branch's **web surface** exists and is younger than 24h. `rl_validate_ci` writes it when the task is observed TERMINAL: a `--scoped` run (`rl_validate_ci({args:["--scoped"]})`, the default for a single-workspace diff) that is `succeeded` with its `Scoped plan` row PASS, Build/TypeScript/Lint each PASS or SKIPPED with at least one PASS, and **no `FAIL` row** writes `gate_tier: scoped`; a `--static` run that is `succeeded` with Build/TypeScript/Lint PASS and **no `FAIL` row anywhere** writes `gate_tier: static`; a Playwright PASS writes `gate_tier: playwright`. A **FAILED** tier (or any `FAIL` row) writes nothing — **fix it or stop, do not hand off.** A SKIPPED tier does not block it; GitHub runs the full suite before merge.

**Agents push web branches themselves** after that green run — "push-ready for the operator" is NOT a valid terminal state for a web branch, because a hand-push skips the gate entirely.

**The fleet never runs the full Playwright suite (operator ruling 2026-10-14).** The fleet gate is `--scoped`/`--static` (whichever the selector allows) plus **only the Playwright specs the branch adds or changes** (a `--scoped`/`--static` run, then `rl_validate_ci({args:["--only-e2e"], e2e_specs:["scripts/smoke/<name>.spec.ts", …], against_env_slug, base_url:"https://slot-N.gamernight.net"})` — ≤20 paths, forwarded as `E2E_SPECS`, desktop + mobile, a PASS writes the playwright-tier sentinel; ROK-1792; ~15–20 min). This holds even when `scripts/smoke/scope-specs.sh` prints `ALL`. **GitHub CI is the full gate:** it runs every spec, sharded, before auto-merge. A full fleet run (`fleet:true e2e_scope:all`, ~60 min) happens only when the operator asks, or when a GitHub run fails on a spec the branch didn't touch and you need to reproduce it. Why: a one-route change on ROK-1774 cost two hour-long full gates that duplicated what GitHub CI runs anyway.

**When you do run it, run BOTH projects.** CI runs desktop AND mobile; **never narrow with `--project=desktop`** — use bare `npx playwright test`, `npx playwright test $(bash scripts/smoke/scope-specs.sh)`, or preferably `./scripts/validate-ci.sh --only-e2e`. New components on shared pages break selectors in OTHER spec files. If a test fails, fix it BEFORE pushing — do NOT use CI as a debugger. **NEVER re-run CI hoping it passes.**

In the `/build` and `/fix-batch`/`/bulk` pipelines the mandatory operator-facing browser check is the **Chrome MCP e2e gate** against the deployed dev env, not scripted Playwright.

Sentinel mechanics, `e2e_scope` and the CI-failure triage checklist: `docs/runbooks/local-ci-gate.md`.
