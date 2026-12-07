# Dev-lane rules — full text

> Moved out of `CLAUDE.md` on 2026-12-04 (ROK-2307, round 2) to cut the Lead's always-loaded context.
> **The binding rules still live in CLAUDE.md** ("## Dev-lane rules"), one line each. This file is the
> full text: commands, the why, history and pointers. Loaded by `fleet-dev-lane` (implementers and
> reviewers) and `fleet-spec-lane` at the start of every lane; a Lead doing a trivial fix itself reads
> the section it touches first. Text below is verbatim from CLAUDE.md as of `origin/main` f100a0e06.
> Not independent — a new rule goes into CLAUDE.md as a one-liner first, then its detail here.

## Code Size Limits (STRICT — enforced by ESLint)

- **Max 300 lines per file** (`max-lines: error`, skipBlankLines + skipComments) — CI lint fails on violations. Run `npm run lint -w api` AND `npm run lint -w web` locally before pushing; both `--static` and `--full` run both. Counts are after stripping blanks + comments, so a raw file may exceed 300 (`wc -l` 360 → counted 295 is fine).
- **Max 30 lines per function** (`max-lines-per-function: warn`, skipBlankLines + skipComments) — upgrades to `error` once existing violations are resolved.
- **Design small from the start** — do not write large files and refactor after. Plan focused modules; extract helpers/sub-services/child components proactively.
- Test files (`*.spec.ts`, `*.test.tsx`) get a relaxed **750-line** limit. Migration files are exempt from both.

## TypeScript strict flags (STRICT — non-negotiable)

`noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are on in every workspace: contract, web (app + specs), api (app + specs), `scripts/smoke` and `tools/*`. CI typechecks each one (`tools/*` via `tools-test-shard` + `tools-typecheck-test-bot`). Never turn either flag off, add an override, or route around an error with `!`, an `as` dodge, `any` or `@ts-expect-error`/`@ts-ignore`. Fix it with a narrowing guard, an early return, `??` with a meaningful default, or a conditional spread for optional keys. In specs an indexed read may use `?.` only inside `expect(...)`; anywhere else a missing element must fail loudly (a `must(x, 'label')` helper). History: ROK-1161 phases 1–8 + tools.

## Infrastructure Changes (STRICT — Dockerfiles, entrypoints, nginx)

**Two deployment topologies exist — understand BOTH before changing either:**
- `api/Dockerfile` — API-only image for docker-compose dev/test (user: `nestjs`, Redis via TCP)
- `Dockerfile.allinone` — Production monolith for Synology NAS (user: `app`, supervisor, Redis via Unix socket at `/tmp/redis.sock` with `770` perms)

**Mandatory before pushing ANY infrastructure change:**
1. Read BOTH Dockerfiles to understand what your change affects
2. Build the allinone image locally: `docker build -f Dockerfile.allinone -t rl:test .`
3. Start it: `docker run --rm -d --name rl-test -p 8080:80 rl:test`
4. Verify: `curl http://127.0.0.1:8080/api/health` returns `{"status":"ok"}`
5. Cleanup: `docker stop rl-test`

**Rules:**
- Infrastructure changes get their OWN PR — never bundle with code changes (a bundled, unvalidated one caused a 1.5hr prod outage)
- Never merge infrastructure PRs without CI passing (container-startup job)
- One fix per outage attempt. If a hotfix fails, REVERT to last known good state — do not stack more fixes
- The allinone entrypoint runs as root (supervisor manages child process users) — do NOT add privilege dropping to `docker-entrypoint.sh`

### Migration Generation Rules

- **Always run `./scripts/fix-migration-order.sh --check`** after generating a migration; a migration-number collision → `git fetch origin && ./scripts/renumber-branch-migrations.sh`.
- **Validate against a real Postgres before pushing:** `./scripts/validate-migrations.sh`.
- **Never hand-edit migration SQL** unless fixing a known Drizzle codegen bug (document it in the commit message). **One migration per schema change.**
- **Migrations must be self-contained (STRICT)** — never depend on data populated by app-side code.
- **Boot-time scripts must instrument errors via Sentry (STRICT)** — import `../src/sentry/instrument` first; on error `Sentry.captureException` → `await Sentry.flush(2000)` → `process.exit(1)` (copy `run-migrations-with-sentry.ts::reportBootFailure`).
- **`npm run db:migrate -w api` uses the programmatic migrator, NOT `drizzle-kit migrate` CLI (ROK-1343).**

Each rule in full: `docs/runbooks/migrations-and-backups.md` → "Moved from CLAUDE.md"; recovery procedures are earlier in the same runbook.

### Games-table INSERT paths must use the name-dedup guard (STRICT)

Postgres UNIQUE constraints treat NULL as never-equal, so `ON CONFLICT (igdb_id)` does NOT fire when an existing row has `igdb_id IS NULL`. Any new code inserting into `games` MUST first call `findGameByNormalizedName(db, name)` (or batch `findGameIdsByNormalizedName`) and merge into the existing row on a match — otherwise the next dedup migration is silently undone on the next deploy.

That guard is a READ then a separate WRITE, so alone it loses a race (ROK-1438, confirmed in prod). It MUST run inside `withGameNameLock(db, name, (tx) => ...)` (`api/src/igdb/games-name-lock.helpers.ts`), which holds `pg_advisory_xact_lock` on the normalized name for the whole find-then-insert. **Use the `tx` it hands you** — work issued against the outer `db` runs on another connection and is not covered. Two consequences inside that transaction:

- **No catch-and-retry around a failing statement.** Under postgres.js a failed statement poisons the whole transaction, savepoints included (memory `reference_postgres_savepoint_does_not_contain_violations.md`). Pre-check for the collision and issue one statement that cannot violate — see `steam-itad-discovery.helpers.ts::hasUniqueKeyCollision`.
- **Fire success callbacks after the call returns,** not inside it. A rolled-back transaction must not have announced writes that never landed.

Path inventory + reproduction history: memory `reference_games_insert_paths.md`. **Append there when adding a new INSERT-into-`games` path.**

## Testing

- **Backend:** `npm run test -w api` (Jest). Coverage: `npm run test:cov -w api`
- **Frontend:** `npm run test -w web` (Vitest). Coverage: `cd web && npx vitest run --coverage`
- **Smoke tests:** `npx playwright test` (Playwright, requires DEMO_MODE=true for auth flows)
- **Read `TESTING.md` before writing or modifying any test file.**
- Shared test infra: `api/src/common/testing/` (drizzle-mock, factories), `web/src/test/` (MSW handlers, render helpers, factories)

### Flake investigation (STRICT — reproduce BEFORE designing a fix)

For ANY fix to a flaky/intermittent integration test, FIRST reproduce in isolation: `./scripts/spec-loop.sh <carrier-spec> 50`. **If it doesn't reproduce in 50+ runs, STOP** — do not ship a global fix on an unreproduced hypothesis. Design the fix only after measurable signal, validate at the same scale (bar: **0 hits in 50 runs**), then run the full integration suite. Doesn't apply to pure unit tests, CI-only environmental flakes, or Discord/browser flakes (companion bot / Playwright loops instead). In ambiguous cases run it anyway — 7 minutes vs days of rework. Harness + protocol detail: `TESTING.md` → "Cheap validation harness" + "Flake-investigation protocol".

### Test Failure Rules (STRICT — applies to ALL agents)

- **NEVER dismiss test failures as "pre-existing" or "unrelated to this change."** Every failure must be investigated and either fixed or tracked in a Linear story with root cause.
- **NEVER use `sleep()` in smoke tests.** Use deterministic wait helpers (`waitForEmbedUpdate`, `pollForCondition`, etc.).
- **NEVER skip or weaken a test assertion to make CI pass.** Fix the code or fix the test infrastructure.
- **Every feature/fix MUST include a test at the lightest tier that actually covers the change** — pick by the surface touched, not by reflex:
  - UI changes (new or changed rendered flow) → Playwright smoke test (desktop + mobile)
  - Discord bot/notification changes (new or changed embed/dispatch/voice path) → Discord companion bot smoke test
  - API-only behavior change → Integration test (Jest, real DB)
  - Pure logic → Unit test
  - **Behavior-neutral diff** (copy/constant/comment/null-guard with no observable change — including a `trivial`-tier fix) → **no new test is required.** Add a single unit assertion if one naturally applies. "No new test for a behavior-neutral change" is an allowed, documented outcome, not a rule violation. Do NOT author a full Playwright/Discord-smoke spec for a one-liner that changes no rendered flow or bot output.

## Discord User Deactivation

When a user leaves the Discord guild, `users.deactivated_at` must flip so they stop receiving DMs, get cancelled from upcoming signups, and disappear from the Players list. There is **no `GuildMemberRemove` listener** — three other layers (50278 classifier / GuildMemberAdd / daily cron) cover the gap. **The 50278 classifier and the daily sweep only deactivate users with `users.guild_member_seen_at` set** (stamped by GuildMemberAdd, by the sweep itself, and on Discord sign-in/link when the bot confirms membership — ROK-1749/1759) — a Discord-OAuth guest never in the guild (poll link / PUG invite) stays active. Every `deactivateUser(userId, reason)` caller passes a reason, shown in the admin notification. **Before adding a 4th, confirm one of the existing three is insufficient.** Layer table + line-level pointers: memory `reference_discord_deactivation_layers.md`.

## Discord Testing (tools/)

Two tools test Discord bot functionality: the **companion bot** (`tools/test-bot/`, discord.js, API-level, CI-safe) and **mcp-discord** (`tools/mcp-discord/`, Playwright-over-CDP, UI-level, local-only — needs `./scripts/launch-discord.sh`). **Use them when testing any Discord-related feature** (events, attendance, notifications, embeds, voice). Helper inventories, the which-tool-when table and the `/admin/test/*` fixture endpoints: `docs/runbooks/discord-testing.md`. Authoring standards: `TESTING.md`.

**When modifying Discord bot code, you MUST:**

1. Run the smoke suite locally before pushing: `cd tools/test-bot && npm run smoke`
2. If a test fails due to an intentional behavior change, update the test to match — do NOT delete or weaken the assertion
3. If adding new Discord functionality, add a corresponding smoke test
4. Never modify a smoke test just to make CI pass — investigate why it broke first
5. Run the no-sleep lint before pushing: `npm run lint:no-sleep` (from `tools/test-bot/`)

**Files that trigger smoke test review:** `api/src/discord-bot/**` · `api/src/notifications/**` · `api/src/events/signups*` · `api/src/events/event-lifecycle*` · `api/src/lineups/standalone-poll/**` (ROK-1392) · `api/src/lineups/scheduling/**` (ROK-1547) · `api/src/guilds/forum/discord/**` (ROK-2272) · `api/src/admin/demo-test*` · `tools/test-bot/src/smoke/**` · `tools/test-bot/src/helpers/polling.ts`

**Key limitation:** bots cannot interact with other bots' message components. Test button/interaction handlers directly in NestJS integration tests instead.
