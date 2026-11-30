# Testing Guide

Testing patterns, anti-patterns, and conventions for Raid Ledger.

## Philosophy

- **Assert on outputs and effects, not implementation details.** Tests should verify what the code *does*, not how it does it internally.
- **Prefer failing tests over false confidence.** A test that always passes is worse than no test — it hides regressions.
- **Test at the right level.** Pure functions get unit tests. Services get integration-style tests with mocked dependencies. Components get behavioral tests via Testing Library.

## Running Tests

```bash
# Backend (unit)
npm run test -w api                    # Run all
npm run test:cov -w api                # With coverage enforcement

# Backend (integration — requires Docker)
npm run test:integration -w api        # Uses Testcontainers (auto-manages PostgreSQL)

# Frontend
npm run test -w web                    # Run all
cd web && npx vitest run --coverage    # With coverage enforcement
npx tsc --noEmit -p web/tsconfig.test.json  # Typecheck the specs (vitest does not)

# Typecheck (web)
npm run build -w web                   # tsc -b && vite build — authoritative

# Contract schemas (Zod)
npm test -w @raid-ledger/contract      # Run all

# Smoke tests (Playwright)
npx playwright test                    # Auto-starts dev server
```

**Web typecheck:** `web/tsconfig.json` is a solution-style config (`files: []`
plus `references`), so `npx tsc --noEmit -p web/tsconfig.json` typechecks
nothing and still exits 0. Use `npm run build -w web` (`tsc -b`, which is how
`scripts/validate-ci.sh` checks them: its Build step), or the two leaf configs
`npx tsc --noEmit -p web/tsconfig.app.json` and
`npx tsc --noEmit -p web/tsconfig.node.json`. Neither covers web test files —
`web/tsconfig.app.json` excludes `src/**/*.test.ts(x)` and `src/test/**`.
To typecheck web specs, run `npx tsc --noEmit -p web/tsconfig.test.json`. It is
gated at 0 errors in `scripts/validate-ci.sh` and the CI lint job, so any spec
type error fails the PR. Specs inherit `noUncheckedIndexedAccess` and
`exactOptionalPropertyTypes` from `web/tsconfig.app.json`: narrow index access
with the helpers in `web/src/test/defined.ts`, and instead of writing an explicit
`undefined` into an optional key, omit the key or use a conditional spread.

**API spec typecheck:** `npx tsc --noEmit -p api/tsconfig.json` (run from the repo root — from `api/` npx resolves tsc 6) covers every api spec, fixture and `common/testing` helper under `noUncheckedIndexedAccess`, gated at 0 errors by `scripts/validate-ci.sh` and the CI lint job (the phase-8 `tsconfig.spec-nuia.json` ratchet is gone; the flag lives in `api/tsconfig.json`). Narrow index access with the helpers in `api/src/common/testing/narrow.ts` (`nonEmpty` / `at` / `defined`) — never an `as`-cast or a non-null `!`.

Contract schema specs live in `packages/contract/src/__tests__/*.spec.ts` and run
under their own node-environment Vitest config (`packages/contract/vitest.config.ts`,
which includes `src/**` only so the compiled `dist/` copies never run twice). CI's
`unit-tests-contract` job and `validate-ci.sh --full` both run them.

### Before a lane reports: `scripts/lane-check.sh`

A lane that ran only the spec it wrote misses three things CI then catches: an untouched neighbour spec in the same folder, a type error in its own spec (ts-jest does not typecheck), and a smoke spec still asserting the text it changed. `scripts/lane-check.sh` (from the worktree root, no arguments) reads the branch's diff against `origin/main` (merge-base, plus uncommitted and untracked files) and runs, one after another:

1. the typecheck of every touched workspace, specs included (`api/tsconfig.json`, `web/tsconfig.test.json`, contract, smoke, tools), after a `contract-build` row when the branch changes `packages/contract/**` or its `dist` is missing;
2. jest/vitest on each **whole touched folder** (not just the changed spec; a folder with no tests is `SKIPPED (no tests)`), contract and tool tests, `node --test` for touched `scripts/*.mjs`;
3. eslint on the changed files, `bash -n` on changed shell scripts;
4. a grep of `scripts/smoke/**` and `tools/test-bot/src/smoke/**` for each string literal the diff removed from non-test source, deleted files included (a hit = FAIL, unless the string is still in non-test source elsewhere: `SKIPPED (still in source)`; at most 200 strings).

It ends with one table (`Step | Target | Result | Seconds`) and `RESULT: PASS|FAIL`, printing the last 40 log lines of any failed step above it. Quote that table in the lane's report. `--plan` prints the selection as JSON without running anything; `LANE_CHECK_ONLY=typecheck,tests,lint,smoke` limits the phases; `LANE_CHECK_WORKERS` (default 2) and `LANE_CHECK_BASE` tune it.

**Replayed (2026-11-23)** against three misses: it FAILs ROK-2298's untouched `signup-not-found.helpers.spec.ts` (jest folder row), ROK-2301's `HubLink` fixture type error (api typecheck row) and ROK-2301's factory spec asserting the old link line (jest folder row). It did **not** flag the ROK-2301 smoke test: that one broke on a reordered line (`endsWith(...)`), not on a removed literal, which the string grep cannot see.

**Memory:** 45–100 s per run; peak RSS 3.8–4.7 GB, set by the api `tsc` (it runs with an 8 GB heap cap). **One lane-check at a time per laptop, enforced by the script:** it takes a machine-wide lock (`$TMPDIR/rl-lane-check.lock`, override `LANE_CHECK_LOCK_DIR`) before any step, so a second lane's run prints `waiting for lane-check pid N` and starts when the first ends; it gives up with exit 75 after `LANE_CHECK_LOCK_WAIT` (900 s), and takes over a lock whose pid is dead, or that has had no pid file for `LANE_CHECK_LOCK_GRACE` (10 s). If the planner prints no plan the run FAILs rather than passing on an empty table. `--plan` skips the lock. Three unserialised runs would take ~14 GB of a 16 GB laptop. lane-check is the one whole-folder run a lane makes on the laptop; anything a lane runs by hand stays a single spec file at `--maxWorkers=1`.

If `tools/test-bot` has no `node_modules`, the test-bot rows FAIL with `run (cd tools/test-bot && npm ci)` — that is setup, not a repo failure.

## Coverage Thresholds

Coverage is enforced in CI. Thresholds are set as a regression floor — they prevent coverage from *dropping*, not mandate a target. The floor is pinned to **(current coverage − 1%)** at the time of the most recent ratchet, so a small unrelated coverage shift does not break CI but a real regression does.

| Metric     | Backend | Frontend |
|------------|---------|----------|
| Statements | 60%     | 46%      |
| Branches   | 50%     | 43%      |
| Functions  | 52%     | 45%      |
| Lines      | 61%     | 49%      |

Config locations: `api/jest.config.js` (`coverageThreshold.global`) and `web/vitest.config.ts` (`coverage.thresholds`).

### Ratchet-up policy

Every quarter (or whenever coverage has clearly grown), bump each threshold up so it sits ~1% below the new actual coverage. Workflow:

1. Run `npm run test:cov -w api` and `cd web && npx vitest run --coverage`, note the `All files` summary.
2. For each metric, set the new threshold to `floor(current%) − 1`.
3. Commit as `tech-debt: ratchet coverage thresholds`. Update the table above in the same commit so it reflects the new floor.

Do not lower a threshold without an explicit, documented reason (e.g. a large legacy module being intentionally excluded). Lowering hides regressions.

A separate follow-up may add per-file thresholds for hotspot modules; the global floor is the baseline either way.

## Backend Patterns

### Test module setup

Use NestJS `Test.createTestingModule()` with mocked providers:

```ts
const module = await Test.createTestingModule({
    providers: [
        MyService,
        { provide: 'DB', useValue: createDrizzleMock() },
        { provide: OtherService, useValue: { doThing: jest.fn() } },
    ],
}).compile();

service = module.get(MyService);
mockDb = module.get('DB');
```

### Drizzle mock

Import the shared flat mock from `api/src/common/testing/drizzle-mock.ts`:

```ts
import { createDrizzleMock, type MockDb } from '../common/testing/drizzle-mock';

const mockDb = createDrizzleMock();

// Control return values via terminal methods:
mockDb.returning.mockResolvedValueOnce([{ id: 1, name: 'Test' }]);
mockDb.limit.mockResolvedValueOnce([{ id: 1 }]);

// For transactions:
mockDb.transaction.mockImplementation(async (fn) => fn(mockDb));
```

**When NOT to use the flat mock:** Queries that terminate at `.where()`, `.from()`, or `.orderBy()` need deep mocks because these methods return `this` (not a thenable). See `characters.service.crud.spec.ts` or `availability.service.spec.ts` for examples.

### Test factories

Use shared factories from `api/src/common/testing/factories.ts`:

```ts
import { createMockUser, createMockEvent } from '../common/testing/factories';

const user = createMockUser({ role: 'admin' });
const event = createMockEvent({ title: 'Raid Night', creatorId: user.id });
```

### Shape assertions

Assert on the *shape* of results, not exact mock values:

```ts
// Good — verifies the service transforms data correctly
expect(result).toMatchObject({
    id: expect.any(Number),
    title: expect.any(String),
    startTime: expect.any(Date),
});

// Bad — circular: mock returns X, test asserts X
expect(result.id).toBe(mockEvent.id);
```

## Frontend Patterns

### Query selection priority

Prefer queries that reflect how users interact with the page:

1. `getByRole('button', { name: /submit/i })` — best
2. `getByLabelText('Email')` — form fields
3. `getByText('Submit')` — visible text
4. `getByTestId('submit-btn')` — last resort

### User interactions

Use `@testing-library/user-event` over `fireEvent`:

```ts
import userEvent from '@testing-library/user-event';

it('submits the form', async () => {
    const user = userEvent.setup();
    render(<MyForm />);
    await user.type(screen.getByLabelText('Name'), 'Test');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.getByText('Saved')).toBeInTheDocument();
});
```

### Accessibility testing

Use `vitest-axe` to catch a11y violations:

```ts
import { axe } from 'vitest-axe';

it('has no accessibility violations', async () => {
    const { container } = render(<MyComponent />);
    expect(await axe(container)).toHaveNoViolations();
});
```

Add a11y checks to interactive components: modals, dropdowns, forms, navigation.

### API mocking with MSW

MSW handlers live in `web/src/test/mocks/handlers.ts`. The server starts automatically via `setup.ts`.

Override handlers in specific tests:

```ts
import { server } from '../../test/mocks/server';
import { http, HttpResponse } from 'msw';

it('shows error state', async () => {
    server.use(
        http.get('http://localhost:3000/events', () =>
            HttpResponse.json({ error: 'fail' }, { status: 500 }),
        ),
    );
    render(<EventsList />);
    expect(await screen.findByText(/error/i)).toBeInTheDocument();
});
```

### Test factories (frontend)

Use shared factories from `web/src/test/factories.ts`:

```ts
import { createMockEvent, createMockUser } from '../../test/factories';

const event = createMockEvent({ title: 'Game Night' });
```

### Render helpers

Use `renderWithProviders()` from `web/src/test/render-helpers.tsx` to wrap components in QueryClient + Router:

```ts
import { renderWithProviders } from '../../test/render-helpers';

renderWithProviders(<MyPage />);
```

When a `vi.mocked(useX).mockReturnValue(...)` needs only some of the hook's fields, use `partialResult<ReturnType<typeof useX>>({ ... })` from `web/src/test/partial-result.ts` instead of an inline `as` cast, so the fields you do give are still typechecked. Specs are typechecked by `web/tsconfig.test.json` in `validate-ci.sh` and the CI lint job.

## Integration Tests (Backend)

Integration tests run against a real PostgreSQL database using [Testcontainers](https://node.testcontainers.org/). They catch bugs that unit tests with `drizzle-mock` cannot — like persistence failures, missing JOINs, and FK constraint issues.

**Requires:** Docker running locally. Testcontainers auto-starts and auto-stops a PostgreSQL container.

### Worker count (ROK-2206)

The api integration suite runs one jest worker per shard by default (`--runInBand`). `RL_INTEGRATION_WORKERS=2` (with `npm run test:integration:workers -w api`) runs two, each on its own DB cloned from a freshly migrated `<base>_tpl`, so files on different workers never share rows. A spec must therefore reach the DB through the test app (`getTestApp()` / its `db`, or `TestApp.connectionString` when it needs a URL of its own), never through `process.env.DATABASE_URL` directly — before `getTestApp()` that is the base DB, and afterwards `getTestApp()` has repointed it at the worker's clone, so its meaning depends on call order. Server-wide state (`pg_stat_statements_reset()`, `CREATE ROLE`) is not isolated by the clones: a spec that touches it holds `acquireCrossWorkerLock` (`api/src/common/testing/cross-worker-lock.ts`) for the whole file. Knobs, the fleet flag and rollback: `docs/runbooks/local-ci-gate.md`.

### When to write integration tests

- CRUD flows where data must persist correctly (settings, events, channel bindings)
- Queries involving JOINs across tables (e.g., channel binding + game name)
- Auth flows (login → token → protected endpoint)
- Any bug found in production that passed unit tests

### Test infrastructure

| File | Purpose |
|------|---------|
| `api/src/common/testing/test-app.ts` | Singleton TestApp: starts container, runs migrations, boots NestJS |
| `api/src/common/testing/integration-helpers.ts` | DB seeding, truncation, login helper |
| `api/jest.integration.config.js` | Jest config targeting `*.integration.spec.ts` |

### Writing an integration test

```ts
import { getTestApp, type TestApp } from '../common/testing/test-app';
import { truncateAllTables, loginAsAdmin } from '../common/testing/integration-helpers';

describe('My Feature (integration)', () => {
    let testApp: TestApp;
    let adminToken: string;

    beforeAll(async () => {
        testApp = await getTestApp();
        adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    });

    afterEach(async () => {
        // Clean slate between tests — re-seeds baseline data
        testApp.seed = await truncateAllTables(testApp.db);
        adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    });

    it('should persist and retrieve data', async () => {
        const res = await testApp.request
            .post('/my-endpoint')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ key: 'value' });

        expect(res.status).toBe(200);
    });
});
```

### Key details

- **Singleton pattern:** `getTestApp()` boots the container and app once per test run (not per file). All suites share the same instance for performance.
- **DB isolation:** `truncateAllTables()` clears all tables and re-seeds baseline data between tests.
- **Baseline seed data:** An admin user with local credentials and a sample game. Access via `testApp.seed`.
- **File naming:** `*.integration.spec.ts` — picked up by `jest.integration.config.js`, excluded from unit test runs.
- **Timeout:** 120s per test (container startup takes ~10-20s on first run).
- **Teardown:** `closeTestApp()` runs automatically via a global `afterAll` hook registered in `setupFilesAfterEnv`. Do not call it manually in your test files.

### Local startup timeout (macOS, parallel jest)

`provisionDatabase()` in `api/src/common/testing/test-app.ts` chains `.withStartupTimeout(60_000)` on the `pgvector/pgvector:pg16` testcontainer to absorb macOS Docker Desktop's vmnet port-binding latency under parallel jest workers. The library default of 10s is too tight when multiple suites spin containers simultaneously and was tripping `Timed out after 10000ms while waiting for container ports to be bound to the host` during `./scripts/validate-ci.sh --full`.

CI is unaffected: GitHub Actions sets `DATABASE_URL` to a Postgres service container, which short-circuits `provisionDatabase()` before testcontainers is touched. The 60s timeout only governs the local fallback path.

### HTTP endpoints vs direct DB operations

Prefer **HTTP endpoints** (`testApp.request.get/post/put/delete`) for tests that verify the full request-response cycle — auth, validation, serialization, and persistence through the real controller+service stack.

Use **direct DB operations** (`testApp.db.insert/select/delete`) only when the controller is not directly testable (e.g., Discord bot endpoints that require a live bot connection) or when verifying DB-level behavior like FK cascades, unique constraints, and JOINs.

## Test File Size Limits

Test files have a **750-line limit** (enforced by ESLint `max-lines` with `skipBlankLines + skipComments`). Functions within test files get a relaxed **60-line** limit (`max-lines-per-function`, warn).

### Splitting large test files

When a test file exceeds 750 lines, split by top-level `describe` block:

```
signups.service.spec.ts (2400 lines)
  → signups.service.signup.spec.ts
  → signups.service.cancel.spec.ts
  → signups.service.promotion-mmo.spec.ts
  → signups.service.roster.spec.ts
  → signups.spec-helpers.ts (shared setup)
```

**Naming convention:** `{original-name}.{concern}.spec.ts`

### Shared test setup

Extract common `beforeEach` setup, mock factories, and module creation into `{name}.spec-helpers.ts`:

```ts
// signups.spec-helpers.ts
export function createSignupsTestModule() {
    return Test.createTestingModule({
        providers: [SignupsService, ...mocks],
    }).compile();
}
```

Import in sibling spec files:
```ts
import { createSignupsTestModule } from './signups.spec-helpers';
```

## Anti-Patterns to Avoid

### 1. "Should be defined" boilerplate

```ts
// Bad — tests that NestJS DI works, not your code
it('should be defined', () => {
    expect(service).toBeDefined();
});
// Fix: delete the test entirely
```

### 2. Circular mock assertions

```ts
// Bad — mock returns mockUser, test asserts mockUser
mockDb.returning.mockResolvedValue([mockUser]);
const result = await service.create(dto);
expect(result.id).toBe(mockUser.id);

// Good — assert on shape/transformation
expect(result).toMatchObject({
    id: expect.any(Number),
    username: expect.any(String),
});
```

### 3. CSS/Tailwind class assertions

```ts
// Bad — breaks when Tailwind classes change
expect(button).toHaveClass('bg-emerald-600');
expect(container).toHaveClass('md:hidden');

// Good — test behavior or visibility
expect(button).toBeEnabled();
expect(container).not.toBeVisible();
```

### 4. Deep Drizzle chain mocks mirroring query builder

```ts
// Bad — couples test to exact query shape
const mockSelect = jest.fn().mockReturnValue({
    from: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockResolvedValue([...]),
        }),
    }),
});

// Good — use flat mock, control via terminal
const mockDb = createDrizzleMock();
mockDb.limit.mockResolvedValueOnce([{ id: 1 }]);
```

### 5. Mock-only assertions (no output check)

```ts
// Bad — only verifies the call was made, not the result
await service.create(dto);
expect(mockDb.insert).toHaveBeenCalledWith(usersTable);

// Good — assert on output first, mock call second
const result = await service.create(dto);
expect(result).toMatchObject({ id: expect.any(Number) });
expect(mockDb.insert).toHaveBeenCalledWith(usersTable);
```

### 6. Testing localStorage directly

```ts
// Bad — tests storage mechanism, not behavior
expect(localStorage.getItem('theme')).toBe('dark');

// Good — test the store state or rendered UI
expect(useThemeStore.getState().theme).toBe('dark');
```

### 7. `vi.doMock()` re-mock fragility

```ts
// Bad — dynamic re-mocking is fragile and hard to debug
vi.doMock('./config', () => ({ featureFlag: true }));
const { MyComponent } = await import('./MyComponent');

// Good — pass config via props or context
render(<MyComponent featureEnabled={true} />);
```

## Smoke Tests (Playwright)

Playwright smoke tests verify end-to-end UI flows in a real browser against a running dev server with demo data. They run in CI via the `smoke-tests` job with `DEMO_MODE=true`.

> **Per-spec fixture requirements** are documented in [`scripts/smoke/README.md`](scripts/smoke/README.md) — read before adding a new spec or debugging a "first-run-only" failure (ROK-1070).

### Directory structure

Tests are split per feature in `scripts/smoke/` (~68 spec files at time of writing — auth, events, lineup-\* flows, admin-\* pages, profile-\*, scheduling polls, …). Shared infrastructure:

```
scripts/
├── playwright-global-setup.ts        # Authenticates admin, resets DB to seed baseline, saves storageState
├── smoke/
│   ├── helpers.ts                    # Shared navigation + viewport helpers
│   ├── api-helpers.ts                # API client + pollForCondition
│   ├── base.ts                       # Shared `test` fixture (import test/expect from here)
│   ├── test-world.ts                 # Per-test isolation (TestWorld — unique prefixes + scoped cleanup)
│   └── *.smoke.spec.ts               # Per-feature specs
```

See `scripts/smoke/README.md` for per-spec fixture requirements.

**File naming convention:** `<feature>.smoke.spec.ts` — Playwright picks up files matching `*.smoke.spec.ts` in `scripts/smoke/` (configured in `playwright.config.ts`).

### Playwright projects

Two viewport projects run every test file:

| Project | Device Profile | Purpose |
|---------|---------------|---------|
| `desktop` | `Desktop Chrome` | Standard desktop viewport |
| `mobile` | `Pixel 5` | Mobile responsive layout testing |

Tests that only apply to one viewport should skip the other:

```ts
test('desktop grid renders event cards', async ({ page }) => {
    test.skip(test.info().project.name === 'mobile', 'Desktop-only test — uses desktop grid selectors');
    // ...
});
```

### Authentication

Global setup (`scripts/playwright-global-setup.ts`) runs before all tests:

1. Authenticates `admin@local` via `POST /auth/local`
2. Hard-resets the DB to the demo seed baseline via `POST /admin/test/reset-to-seed` (ROK-1186 — wipes stale fixtures from previous runs; falls back to `POST /admin/settings/demo/install` if the reset endpoint is unavailable), then archives any leftover `smoke-w*` lineups from a previous run
3. Saves `storageState` to `scripts/.auth/admin.json`

All tests inherit this authenticated state automatically. For tests that need an unauthenticated context:

```ts
test('redirects to login when unauthenticated', async ({ browser }) => {
    const context = await browser.newContext({ storageState: undefined });
    const page = await context.newPage();
    // ... test unauthenticated behavior ...
    await context.close();
});
```

### Writing a Playwright smoke test

1. Create a new file `scripts/smoke/<feature>.smoke.spec.ts` (or add to an existing file if the feature fits)
2. Import `test` and `expect` from `./base` (NOT `@playwright/test` directly) — the shared fixture wraps `page.goto()` with `domcontentloaded` and exposes a per-test `world` fixture (`TestWorld`); tests that create entities should destructure `{ world }` and embed `world.uid('...')` in every created title so parallel workers never collide and cleanup is prefix-scoped. Use shared helpers from `./helpers` and `./api-helpers`
3. Keep tests resilient — use `isVisible().catch(() => false)` guards for optional UI elements
4. Test for absence of errors rather than exact content: `expect(page.locator('body')).not.toHaveText(/something went wrong/i)`
5. Use `test.skip()` with a descriptive reason for viewport-specific tests
6. Clean up resources in `finally` blocks when tests create data via API

### Running locally

```bash
npx playwright test                               # All tests — auto-starts dev server on :5173
npx playwright test --project=desktop              # Desktop viewport only
npx playwright test --project=mobile               # Mobile viewport only
npx playwright test scripts/smoke/events.smoke.spec.ts  # Single file
npx playwright test --ui                           # Interactive UI mode
BASE_URL=http://localhost:80 npx playwright test   # Against Docker
```

**Local full-suite runs mass-timeout under Vite saturation.** A local `npx playwright test` fans every worker at one dev server; when the machine is loaded you get **>20 failures spread across unrelated spec files**, nearly all of them timeouts. That pattern is the harness starving, not 20 regressions. The recipe:

```bash
npx playwright test --last-failed --workers=2   # re-run only the failures, serialised
```

Only the specs that fail *again* under `--workers=2` are real failures — triage those and ignore the rest. GitHub CI shards the suite so it never hits this; do not "fix" a spec based on a saturated local run.

### When to poll the API instead of the UI

If a Playwright assertion depends on a `useQuery`-backed value, **poll the source `/admin/...` endpoint before the UI assertion**. React Query keeps fetched data fresh for 15 seconds (`staleTime`). If the cache holds an empty fetch from a sibling test or a too-early load, the panel will keep rendering empty data for the lifetime of the test — no amount of `expect(...).toBeVisible({ timeout: ... })` rescues this, because the UI never updates.

The fix is mechanical: wait until the API has the post-write state, *then* navigate / assert the UI.

```ts
// Bad — races useQuery's staleTime cache
await apiPost(token, '/admin/test/seed-foo', {});
await page.goto('/admin/foo');
await expect(page.getByText(/seeded row/)).toBeVisible({ timeout: 15_000 });

// Good — poll the source endpoint first; the UI assertion still runs
await apiPost(token, '/admin/test/seed-foo', {});
await pollForCondition(
    async () => {
        const data = await apiGet(token, '/admin/foo');
        return data?.items?.length ? data : null;
    },
    { timeoutMs: 15_000, description: '/admin/foo has rows' },
);
await page.goto('/admin/foo');
await expect(page.getByText(/seeded row/)).toBeVisible({ timeout: 15_000 });
```

`pollForCondition` is exported from `scripts/smoke/api-helpers.ts`. The canonical pattern in the wild is `scripts/smoke/admin-slow-queries-log.smoke.spec.ts:48` — `waitForSlowQueryFile` polls `/admin/logs` directly and includes a cron `lastStatus`/`lastError` diagnostic on timeout. Use the shared helper unless you need richer diagnostics.

Background: `feedback_smoke_polling_for_async_writes.md` (ROK-1156, the original incident). Default to API polling for any smoke assertion that depends on a `useQuery`-backed value.

### Smoke specs and the Discord bot

GitHub CI runs the Playwright suite with **no connected Discord bot**, so the endpoints that read the bot's guild answer empty, `null` or 503 there — `GET /admin/discord/bindings` returns `{ data: [] }`, `GET /discord/channels` is a 503, `GET /discord/members/list` is `[]` — and the pages that render that data hide it (`/admin/settings/discord/channels` drops its channel selectors and lists no bindings). A fleet env or laptop with a bot returns real rows, so a spec asserting them passes locally and fails in every CI project (PR #1721, `admin-discord-lifecycle`, which opened the Channels page and asserted binding rows).

Pick one, in this order, **per test**:

1. **Fixture the endpoint with `page.route`** (preferred — the spec asserts everywhere). Route the exact endpoint (or, for a page, the bot status `GET /admin/settings/discord-bot` plus the data it renders) before `page.goto`; examples: `admin-discord-join-post.smoke.spec.ts`, `admin-game-roles.smoke.spec.ts`.
2. **`requireDiscordBot(test, token, reason)`** from `scripts/smoke/discord-bot.ts` when the test needs the real guild — call it in that test's body or in a `beforeAll`/`beforeEach` of its `describe`. It skips with the reason when the bot is offline, **throws** when the status call itself fails (a 401/500 is not "no bot"), and polls up to 20s while the bot reports `connecting: true` after an env boot. `discordBotConnected(token)` is the boolean behind it.
3. **`{ annotation: DISCORD_BOT_OPTIONAL }`** on a `test`/`describe` that opens a bot-gated page but asserts only what renders without a bot (`admin-discord.smoke.spec.ts`). It covers pages and test ids only, never API calls.

**`SMOKE_REQUIRE_DISCORD_BOT=1`** turns "no bot" into a failure: `requireDiscordBot` throws instead of skipping. Set it where a bot is expected (a fleet slot env with the bot configured), so a dead bot fails the gate instead of skipping every guarded test. GitHub CI and laptops leave it unset and keep the skip.

`scripts/smoke-discord-bot-guard.spec.mjs` (node:test, run by CI's `scripts/*.spec.mjs` step) fails when a test in a `*.smoke.spec.ts` references a bot-gated thing with none of the three. The list is `BOT_GATED` in `scripts/smoke/discord-bot-guard.mjs`: API endpoints (from any controller that returns empty/503 without a guild), web page routes and `data-testid`s that render only with a bot. It is hand-maintained — **when you add a bot-gated endpoint, page or test id, add a row** (the comment above the const says how). The scan is a heuristic: a path built at runtime or a request made in a shared helper file is not seen, and a route fixture counts by its matcher even if its handler passes the request through.

## Smoke Test Authoring Standards (Discord Companion Bot)

Discord smoke tests live in `tools/test-bot/src/smoke/tests/`. These rules ensure reliability and eliminate flaky timing issues.

### Rule 1: No `sleep()` calls

**Never** use `sleep()`, `setTimeout`, or fixed delays. Use deterministic wait helpers instead:

```ts
// BAD — flaky, wastes CI time
await sleep(2000);

// GOOD — drains all BullMQ queues before continuing
await awaitProcessing(ctx.api);

// GOOD — polls until a condition is met
await pollForCondition(
  async () => {
    const result = await ctx.api.get(`/some-endpoint`);
    return result.ready ? result : null;
  },
  ctx.config.timeoutMs,
  { intervalMs: 2000 },
);
```

### Rule 2: Every async side-effect needs a deterministic wait

After any action that triggers background processing (signups, cancellations, reschedules, roster changes), call `awaitProcessing(ctx.api)` before asserting on the result. This drains all BullMQ queues server-side.

### Rule 3: New wait helpers go in shared modules

- **API-triggered waits** (queue drains, DB flushes): `tools/test-bot/src/smoke/fixtures.ts`
- **Polling helpers** (channel messages, DMs, conditions): `tools/test-bot/src/helpers/polling.ts`

Available helpers:

| Helper | Location | Purpose |
|--------|----------|---------|
| `awaitProcessing(api)` | `fixtures.ts` | Drain all BullMQ queues |
| `flushVoiceSessions(api)` | `fixtures.ts` | Flush in-memory voice sessions to DB |
| `flushEmbedQueue(api)` | `fixtures.ts` | Wait for pending embed-sync work to land (never deletes jobs) |
| `flushNotificationBuffer(api)` | `fixtures.ts` | Flush buffered notifications |
| `pollForCondition(check, timeout)` | `polling.ts` | Generic condition poller with backoff |
| `pollForEmbed(channelId, predicate, timeout)` | `polling.ts` | Poll channel for matching message |
| `waitForEmbedUpdate(channelId, predicate, timeout)` | `polling.ts` | Event listener + poll fallback for edits |
| `waitForDM(userId, predicate, timeout)` | `polling.ts` | Poll DM channel for matching message |

### Rule 4: Timeouts are generous

- Default timeout: 60s via `ctx.config.timeoutMs` (env-overridable with `SMOKE_TIMEOUT_MS`)
- Use `ctx.config.timeoutMs` for standard timeouts; override with a literal only for known-slow paths (reminders, cron-triggered)

### Rule 5: Tests must be idempotent

- Create unique resources per test (use `createEvent(api, 'tag')` which generates UIDs)
- Clean up in `finally` blocks — delete events, bindings, and other test data
- Never depend on state from a previous test

### Rule 6: Every matched embed is swept for render rules (ROK-1466)

`pollForEmbed`, `waitForEmbedUpdate`, `waitForDM` and `waitForMessage` run the
message they matched through `assertMessageRenderRules` before handing it to
your test. The sweep catches what a Discord client would render as garbage:

* `<t:…>` timestamps, `<@…>` / `<@&…>` / `<#…>` mentions and `[text](url)`
  masked links in `author.name`, `footer.text` or `title` — Discord treats all
  three slots as plain text.
* Markdown (`**bold**`, `~~strike~~`, `__underline__`, `` `code` ``) in
  `author.name` or `footer.text`. Titles are exempt: Discord *does* render
  markdown there and the ROK-1460 CANCELLED card strikes its title through on
  purpose.
* Discord's API limits — title 256, description 4096, field value 1024
  (non-empty), 25 fields, 10 embeds per message.

Pass `{ skipRenderRules: true }` **only** when a test deliberately reads an
embed expected to violate a rule. Never use it to quiet a failure — a violation
means real users are seeing `<t:0:R>` in their client.

Run the helpers' own gate (no Discord connection needed):

```bash
cd tools/test-bot && npm run test:render-rules
```

`validate-ci.sh`'s "Tools unit tests" step runs it too.

### Rule 7: Lint before pushing

Run the no-sleep lint to catch accidental `sleep()` regressions:

```bash
cd tools/test-bot && npm run lint:no-sleep
```

This script (`tools/test-bot/scripts/no-sleep-lint.sh`) scans all smoke test files for `sleep()` calls and fails if any are found.

## Discord Smoke Tests (Companion Bot)

The Discord companion bot runs smoke tests (see `tools/test-bot/src/smoke/tests/*.test.ts`) that validate real Discord behavior end-to-end — embed posting, roster calculations, DM notifications, interaction flows, and voice activity. These extend the authoring standards above with operational details.

### Directory structure

~30 test files live in `tools/test-bot/src/smoke/tests/` covering embed lifecycle, roster calculation, DM notifications, interaction flows, voice activity, lineup flows (nomination/voting/tiebreaker/abort), scheduled-event lifecycle, slash commands, and push content. See the file names for current coverage areas.

Shared infrastructure in `tools/test-bot/src/smoke/`:

```
tools/test-bot/src/smoke/
├── api.ts               # HTTP client for API calls
├── assert.ts            # Assertion helpers (assertEmbedTitle, assertHasButton, etc.)
├── config.ts            # Smoke config from env vars (API_URL, guild ID, timeouts)
├── fixtures.ts          # Test fixtures (createEvent, signup, awaitProcessing, etc.)
├── channel-pool.ts      # Per-worker channel allocation
├── retry.ts             # Retry helpers
├── run.ts               # Test runner — connects bot, discovers channels, runs all suites
├── setup.ts             # Runner setup
├── types.ts             # SmokeTest and TestContext type definitions
├── cdp/                 # CDP helpers for the DISCORD_CDP-gated UI-level tests
└── tests/               # ~30 per-feature test files (*.test.ts)
```

### CDP-gated tests

A subset of smoke tests (`tests/cdp-*.test.ts`) drives the local Discord Electron client over CDP (helpers in `smoke/cdp/`) to exercise UI-level flows the bot API cannot (e.g. invoking slash commands as a user). They are gated behind `DISCORD_CDP=true`, require `./scripts/launch-discord.sh` (CDP on :9222), run sequentially (never concurrent with voice tests), and are local-only — they do not run in CI.

### Test anatomy

Each smoke test implements the `SmokeTest` interface:

```ts
const myTest: SmokeTest = {
  name: 'Descriptive test name',
  category: 'embed',  // Used for reporting/filtering
  async run(ctx: TestContext) {
    const ev = await createEvent(ctx.api, 'unique-tag', { /* overrides */ });
    try {
      // Wait for embed to appear in Discord channel
      const msg = await pollForEmbed(
        ctx.defaultChannelId,
        (m) => m.embeds.some((e) => e.title?.includes(ev.title)),
        ctx.config.timeoutMs,
      );
      // Assert on the embed content
      assertEmbedTitle(msg.embeds[0], /expected pattern/);
    } finally {
      await deleteEvent(ctx.api, ev.id);  // Always clean up
    }
  },
};
```

### Setup and running

1. Configure `tools/test-bot/.env` with bot token and guild ID
2. Ensure the API is running with `DEMO_MODE=true` and the Discord bot is connected
3. Run:

```bash
cd tools/test-bot && npm run smoke       # Full suite
cd tools/test-bot && npm run lint:no-sleep  # Verify no sleep() calls before pushing
```

### Files that trigger smoke test review

When any of these files change, Discord smoke tests should be run and reviewed. See `CLAUDE.md` for the quick-reference trigger file list.

- `api/src/discord-bot/**` — bot listeners, embed factory, channel bindings, voice state
- `api/src/notifications/**` — notification dispatch, DM embeds, reminder services
- `api/src/events/signups*` — signup creation, auto-allocation, roster assignment
- `api/src/events/event-lifecycle*` — cancel, reschedule, delete flows
- `tools/test-bot/src/smoke/**` — the smoke tests themselves

## TDD Workflow

Raid Ledger follows a test-driven development (TDD) workflow where the test agent writes failing tests first, and the dev agent builds code to make them pass. This ensures every feature ships with coverage and that specs are validated before implementation begins.

### When to write tests first

| Scenario | Write test first? | Rationale |
|----------|--------------------|-----------|
| New feature with clear AC | Yes | Spec is well-defined — translate AC into assertions |
| Bug fix with reproduction steps | Yes | Write a failing test that reproduces the bug, then fix it |
| Refactoring existing code | Yes (if missing) | Add coverage for current behavior before restructuring |
| Exploratory spike | No | Spike first, add tests when the approach solidifies |
| Docs-only / config changes | No | No runtime behavior to test |

### The TDD flow

1. **Test agent reads the spec** — acceptance criteria, architect guidance, and any linked issues
2. **Test agent writes failing tests** — one or more tests per AC, committed to the feature branch
3. **Dev agent pulls the failing tests** — builds the implementation to make them pass
4. **Dev agent runs all tests** — confirms the new tests pass and no existing tests regress
5. **Both verify** — the test agent may add edge-case tests after the initial implementation

### Test type mapping

Every feature or fix requires an end-to-end test. The type depends on what changed:

| Change type | Test type | Location | Example |
|-------------|-----------|----------|---------|
| UI feature / page | Playwright smoke test | `scripts/smoke/<feature>.smoke.spec.ts` | New page renders, form submits, responsive layout works |
| Discord bot / notification | Companion bot smoke test | `tools/test-bot/src/smoke/tests/` | Embed posts correctly, DM delivered, roster updates reflected |
| API endpoint / service | Integration test | `api/src/**/*.integration.spec.ts` | CRUD persists, JOINs work, auth enforced |
| Pure logic / utility | Unit test | `api/src/**/*.spec.ts` or `web/src/**/*.test.ts` | Function produces correct output for all edge cases |

### Writing a failing test from a spec

Start from the acceptance criteria and work backwards:

```ts
// AC: "Reschedule modal shows player availability count"
test('reschedule modal shows signup count', async ({ page }) => {
    await navigateToFirstEvent(page, testInfo);
    await page.getByRole('button', { name: 'Reschedule' }).click();
    // This assertion will FAIL until the feature is implemented
    await expect(page.getByText(/player availability/i)).toBeVisible({ timeout: 5_000 });
});
```

For backend features, write the integration test against the expected API contract:

```ts
// AC: "PATCH /events/:id/reschedule returns new start time"
it('returns updated start time after reschedule', async () => {
    const res = await testApp.request
        .patch(`/events/${eventId}/reschedule`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ startTime: newTime, endTime: newEndTime });
    expect(res.status).toBe(200);
    expect(new Date(res.body.startTime).getTime()).toBe(newTime.getTime());
});
```

## E2E Test Requirements

Every feature and bug fix must include an end-to-end test. This is not optional — untested code does not ship.

### What qualifies as an e2e test

| Change type | Required test | What it proves |
|-------------|--------------|----------------|
| UI changes | Playwright smoke test (both `desktop` and `mobile` projects) | Page renders, interactions work, responsive layout correct |
| Discord bot / notification changes | Companion bot smoke test | Real Discord messages sent, embeds correct, DMs delivered |
| API-only changes | Integration test (Jest, real DB via Testcontainers) | Full request→response cycle works with real persistence |
| Pure logic | Unit test | All edge cases covered, transformations correct |

### Coverage must be meaningful

A test that only checks "no crash" is insufficient. Tests must verify the **behavioral outcome** described in the acceptance criteria:

```ts
// Insufficient — only proves the page loads
await expect(page.locator('body')).not.toHaveText(/something went wrong/i);

// Sufficient — proves the feature works
await expect(page.getByRole('heading', { name: 'Reschedule Event' })).toBeVisible();
await expect(page.getByText(/player availability/i)).toBeVisible();
```

### When multiple test types apply

Some features span multiple layers. In those cases, write tests at each relevant level:

- A Discord embed feature needs both a **companion bot smoke test** (embed content) and a **unit test** (embed builder logic)
- A new API endpoint needs both an **integration test** (persistence + auth) and a **Playwright smoke test** if it has a UI

## Test Failure Rules

Test failures are treated as blocking issues. No exceptions.

### NEVER dismiss failures as "pre-existing"

Every test failure encountered during development must be investigated. If the failure is genuinely unrelated to the current change:

1. Identify the root cause
2. Fix it in the current PR if the fix is small
3. If the fix is non-trivial, create a Linear story with the root cause and a reproduction path — do NOT just skip the test

### NEVER skip or weaken assertions to make CI pass

```ts
// NEVER DO THIS — weakening an assertion to avoid a failure
test.skip('embed shows roster count');  // "Skipping flaky test"

// NEVER DO THIS — loosening the assertion
expect(rosterCount).toBeGreaterThanOrEqual(0);  // Was: expect(rosterCount).toBe(3)
```

If a test is failing, the correct response is one of:
- **Fix the code** — the test caught a real bug
- **Fix the test infrastructure** — a helper or mock is misconfigured
- **Update the test** — the behavior intentionally changed (document why in the commit message)

### Every failure gets investigated

When a test fails in CI or locally:

1. **Read the full error** — stack trace, assertion diff, screenshot (Playwright)
2. **Reproduce locally** — run the specific test in isolation
3. **Identify root cause** — is it a code bug, test bug, or environment issue?
4. **Fix or track** — fix in-PR or create a Linear story with root cause analysis

### No `sleep()` in smoke tests

This rule is critical for reliability. See the "Smoke Test Authoring Standards" section above for deterministic wait helpers. The `lint:no-sleep` script enforces this automatically.

## Debug Knobs

Environment variables that toggle diagnostic behavior in the test infrastructure. All default OFF — set `=true` to enable.

| Var | Effect | When to use |
|-----|--------|-------------|
| `RL_TEST_SOCKET_DEBUG` | Wraps the integration test HTTP server with `connection`/`error`/`close hadError`/`clientError` logging AND wraps the supertest agent so any `socket hang up`/`ECONNRESET` rejection writes a process-state snapshot under `planning-artifacts/test-infra-snapshots/snapshot-<iso>.json` (5 buckets: postgres pool, BullMQ workers, active handles, cron jobs, redis-mock). | Diagnosing rotating-suite `socket hang up` / ECONNRESET flakes. See `docs/spikes/rok-1249-test-infra-layer-3.md` for the wiring + a captured-snapshot example. |
| `THROTTLE_DISABLED` | Disables rate limiting in the integration NestJS app. Set automatically by `integration-setup.ts`. | Don't set manually — preconfigured. |
| `CRON_DISABLED` | Stops every `@Cron` / plugin-host cron in `SchedulerRegistry` after `app.init()`, and also skips the `CronJobService` and `VersionCheckService` boot timers (ROK-1777: the version check wrote `app_settings` mid-test). Set automatically by `integration-setup.ts` (ROK-1232). | Don't set manually — preconfigured. |

### Reproducing the rotating-suite flake

`scripts/repro-test-infra-flake.sh` runs the integration suite repeatedly with `RL_TEST_SOCKET_DEBUG=true` until a flake hits or `MAX_RUNS` (default 20) is exhausted. On hit, the snapshot is written automatically and the loop exits with the failing run's log path printed to stdout.

```bash
MAX_RUNS=30 ./scripts/repro-test-infra-flake.sh
```

## Cheap validation harness — `scripts/spec-loop.sh` (STRICT — cheap experiments first)

(Canonical home of this section — moved from CLAUDE.md 2026-06-06.)

Per memory `feedback_cheap_experiments_first.md`: falsify hypotheses with N=1 deterministic experiments BEFORE paying for N=30 instrumented loops.

`./scripts/spec-loop.sh <spec-pattern> [N] [STOP_ON_FIRST=true|false]` loops a single Jest integration spec N times (default 50) and tabulates results. Single-file isolation is **7-15 s per run vs ~7 min** for the full suite. The script greps each run for flake-class patterns (`socket hang up`, `ECONNRESET`, `Parse Error`, `HPE_*`) — same set the runtime `socket-debug.ts::isFlakeError` matches.

**When to use:**
- **Pre-fix repro:** confirm a flake exists at a measurable rate before designing a fix. Saves rework on phantom bugs.
- **Post-fix validation:** 0/50 on the carrier spec is a strong signal the fix works at the per-file level. Pair with a full-suite run before shipping.
- **Mechanism discrimination:** intra-file (reproduces in isolation) vs cross-file (only on full suite) → narrows the search space cheaply.
- **Config A/B sweeps:** 3-5 runs each for several config values (e.g. `maxSockets: 1 / 2 / 5`) → discriminate trade-offs in minutes.
- **Hypothesis falsification:** if you suspect mechanism X, write a focused micro-test, run it 100× in seconds, and either confirm or eliminate the path.

**Output:** `/tmp/spec-loop-<pattern>-<ts>/summary.tsv` (run / exit / wallclock_s / flake_count / excerpt) plus per-run logs. Exit 0 = all clean; 1 = at least one flake hit or non-zero exit.

**Provenance:** the pattern emerged during ROK-1264 Tier-1 investigation; history in `docs/spikes/rok-1250-residual-layer-5.md` §2.

### Flake-investigation protocol (STRICT — reproduce BEFORE designing a fix)

For ANY change presented as a fix for a flaky, intermittent, or non-deterministic integration test failure, an agent **MUST** establish empirical baseline rates BEFORE designing the fix. Skipping this step has cost multiple multi-hour spike cycles — see `docs/spikes/rok-1250-residual-layer-5.md`.

**Required order:**

1. **Reproduce in isolation first** — `./scripts/spec-loop.sh <suspected-carrier-spec> [N]`. Default N=50. Two outcomes:
   - **Reproduces** (≥1 hit in 50 runs) → intra-file mechanism. Cheap iterative fix-validation is now unlocked.
   - **Does NOT reproduce** in 50+ runs → cross-file, environmental, or wrong carrier suspect. STOP and re-examine. Do not jump to a global fix on an unreproduced hypothesis.
2. **Design the fix** only AFTER step 1 gives you measurable signal.
3. **Validate the fix at the same per-spec scale** — `./scripts/spec-loop.sh <same-spec> 50`. Bar: **0 hits in 50 runs**. If the rate dropped but isn't zero, the fix is incomplete OR the wrong shape.
4. **Run the full integration suite** AFTER per-spec validation passes. This is where global-config changes (shared agents, server timeouts, env-level patches) reveal incompatibility with OTHER specs.

**Skipping any step:**
- Skip step 1 → no falsifiable baseline. Fix may address a phantom bug or the wrong mechanism. Operator and reviewer have no way to validate the diagnosis.
- Skip step 3 → no per-spec proof the fix actually does what's claimed.
- Skip step 4 → ship a regression to unrelated specs (the events.spec failure pattern this rule exists to prevent).

**When the protocol doesn't apply:**
- Pure unit tests (deterministic by design — they're either passing or buggy)
- Environmental flakes only reproducible on Render/CI (record this explicitly; spec-loop is local)
- Discord-bot or browser-UI flakes (use the companion bot or Playwright loops instead)

In ambiguous cases: run the protocol anyway. The cost is 7 minutes; the rework cost when skipped is days.

## Exemplary Reference Files

These files demonstrate best testing practices — use them as templates:

### Backend
| File | Pattern |
|------|---------|
| `settings/encryption.util.spec.ts` | Pure function testing with real crypto, edge cases |
| `events/recurrence.util.spec.ts` | Pure functions, timezone/DST edge cases |
| `sentry/sentry-exception.filter.spec.ts` | HTTP/non-HTTP contexts, non-Error throwables |
| `discord-bot/discord-bot-client.service.spec.ts` | Real bot lifecycle, error recovery |
| `discord-bot/listeners/signup-interaction.buttons.spec.ts` (+ siblings `.menus` / `.race-conditions` / `.cooldown-cleanup` / `.adversarial`) | Full signup flows, cooldowns; also a live example of the `{name}.{concern}.spec.ts` split + `spec-helpers` convention |
| `settings/settings.integration.spec.ts` | **Integration test exemplar** — real DB CRUD, encrypted settings persistence |

### Frontend
| File | Pattern |
|------|---------|
| `components/common/UserLink.test.tsx` | Propagation, avatar fallbacks, ARIA labels |
| `components/events/event-card.test.tsx` | Factory pattern, behavioral assertions, fake timers |
| `components/ui/modal.test.tsx` | Focus trap, ESC key, backdrop click, vitest-axe |
| `lib/avatar.test.ts` | Pure function, URL construction edge cases |

### Playwright Smoke Tests
| File | Pattern |
|------|---------|
| `scripts/smoke/events.smoke.spec.ts` | Desktop/mobile viewport skipping, navigateToFirstEvent helper, API-driven test data with `finally` cleanup, regression test blocks |

### Discord Smoke Tests
| File | Pattern |
|------|---------|
| `tools/test-bot/src/smoke/tests/channel-embeds.test.ts` | SmokeTest interface, pollForEmbed + waitForEmbedUpdate, `finally` cleanup with deleteEvent, MMO-aware overrides, assertEmbedTitle/assertHasButton assertions |
