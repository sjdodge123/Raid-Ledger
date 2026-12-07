/**
 * ROK-1525 — the Library filter row and the clickable card badges.
 *
 * Surfaces driven, as the admin viewer, on EVERY project:
 *   • /games Discover tab — the Players segments (Any / 2 / 3 / 4 / 5+) and
 *     the owners checkbox, which since ROK-1659 sit behind the ONE Filters
 *     entry (`games-filters.ts`: the toolbar funnel + inline panel at 1024px
 *     and up, the Filters FAB + BottomSheet below)
 *   • a preset pick → `?players=<key>` + a narrowed Discover grid + the
 *     null-semantics hint line
 *   • a reload of that URL → the same narrowed view (the URL-persistence AC)
 *   • a card's player badge → the same filter, WITHOUT the card's own click
 *     target firing
 *   • `Players are looking` + a preset composing into one URL
 *
 * ─── THE SPEC SEEDS ITS OWN EVIDENCE ────────────────────────────────────────
 * It used to DERIVE its fixtures from whatever `GET /games/discover` returned
 * — the first preset that both KEPT a discover card and DROPPED one — and fail
 * the gate below when no preset discriminated. That made the file green or red
 * BY ENVIRONMENT: the fleet env's IGDB-enriched corpus has player-count
 * variety (803/0 there), GitHub CI's seeded DB has none at all, so every
 * preset dropped everything and the gate fired on a product that was working.
 *
 * So `beforeAll` now seeds two games with EXPLICIT ranges through
 * `POST /admin/test/seed-player-count-games` — `1-1`, which every preset
 * drops, and `2-5`, which every preset keeps — and the resolvers below prefer
 * that pair. A kept/dropped pair therefore exists on ANY env, including one
 * that already had variety: the seed adds evidence, it never removes any.
 * `demo-test-player-count.helpers.ts` carries the why of the mechanism (a
 * `fixed` dynamic discovery row, because every static row is either
 * Redis-cached or ranked by a corpus-relative metric).
 *
 * The generic scan survives as the FALLBACK, so a corpus that can prove the
 * narrowing on its own still does; the gate still fails loudly rather than
 * skipping when neither path can. A green run on a corpus that cannot prove
 * narrowing is worse than a red one.
 *
 * ─── WHAT THAT COSTS IN SHARED STATE ────────────────────────────────────────
 * Two fixture games and one approved discovery-category row, upserted by name.
 * They are deliberately NOT torn down — the desktop and mobile projects run
 * this file concurrently against one DB and an eager `afterAll` wipes the
 * other project's in-flight state (the lesson `dynamic-categories.smoke.spec`
 * already records against its own TRUNCATE). That spec's `beforeAll` DOES
 * truncate `discovery_category_suggestions`, which can take this file's row
 * with it, so the seed is re-run per test: it is one idempotent POST and it
 * closes the window to a single page load.
 *
 * Everything else here still writes nothing. The filters are client-side
 * predicates over rows the page already fetched (ROK-1525 decision: no
 * endpoint param, no contract change). The read it makes —
 * `GET /games/discover` — is the same request the page makes, taken BEFORE any
 * UI assertion so React Query's staleTime cannot serve a different corpus than
 * the one the expectations were derived from (the ROK-1156 poll-the-API-first
 * rule).
 *
 * ─── THE FIXTURE IS WHAT EVERY PAYLOAD OF THE LOAD AGREES ABOUT ─────────────
 * Deriving it from a SEPARATE `GET /games/discover` is a time-of-check /
 * time-of-use gap, and it went red on the fleet exactly there: one call saw
 * `World of Warcraft Classic` with no IGDB `playerCount` (so the spec elected
 * it "the card the preset drops"), a call moments later saw it enriched to
 * `1-40` (so the preset legitimately KEPT it), and `expectCardGone` failed
 * with `expected 0, received 3` on a filter that was working correctly.
 *
 * Capturing "the" response the page made does NOT close that gap, because the
 * page makes the call TWICE per load: `useGamesDiscover` keys on
 * `useViewerCacheScope()` (`use-games-discover.ts`), which is `'anon'` until
 * `['auth','me']` resolves and the viewer id after — two query keys, two
 * fetches. Waiting for the first one hands the spec the PRE-auth corpus while
 * the grid goes on to render the post-auth one, so IGDB enrichment landing
 * between them reopens the exact same misclassification.
 *
 * So the corpus is now every `/games/discover` payload the load produced,
 * admitted only where they UNANIMOUSLY agree about a game's `playerCount`. A
 * game whose range changed mid-load is not evidence of anything and is simply
 * not eligible as a fixture; what survives is true of the grid whichever
 * payload won the race. The `beforeAll` poll survives as the availability gate
 * (ROK-1156: never assert against a grid whose source has not answered yet),
 * not as the source of the expectations.
 *
 * ─── AND THE CLASSIFICATION IS CHECKED AGAINST THE RENDERED GRID ────────────
 * `expectFilteredGridSupports` re-derives, from the DOM, that EVERY card the
 * filtered grid still shows satisfies the same predicate. A bare
 * `toHaveCount(0)` on one nominated card can only fail with a count; this
 * fails by NAME, so any future drift between this file's mirror of
 * `supportsPlayerCount` and the product's own says which game exposed it.
 *
 * ─── DUAL-GRID RULE (`games.smoke.spec.ts:144-153`) ─────────────────────────
 * The Discover rows render TWICE — `hidden md:block` carousels of
 * `UnifiedGameCard` (a `/games/:id` link) and `md:hidden` rows of `DrawerCard`
 * (a `Research <name>` button). Presence assertions therefore take the union of
 * both handles and scope to `:visible`; absence assertions take both handles
 * UNQUALIFIED, so a filtered-out game has to be gone from BOTH trees. Both are
 * scoped to the `discover-grid` container (`games-page-discover.tsx`) so the
 * claim they make is the one under test — gone from the FILTERED grid — rather
 * than a claim about every banner, prompt and carousel the route happens to
 * render around it.
 *
 * ─── ONE SURFACE HAS CLICKABLE BADGES, ON PURPOSE ───────────────────────────
 * Slice 4 put activation on `DrawerCard` only — i.e. the `md:hidden` Discover
 * rows. The desktop carousel renders `GameDiscoverCard` → `UnifiedGameCard`,
 * which ROK-1129 unifies and which was deliberately left inert. The badge test
 * below therefore asserts the click on mobile and asserts the DELIBERATE
 * ABSENCE on desktop, so the scope boundary is pinned rather than assumed.
 *
 * TDD: every assertion here fails on the pre-ROK-1525 tree — the preset
 * control, the `players` param and the activatable badges do not exist there —
 * and the Filters-entry ones fail on the pre-ROK-1659 chip row, which had no
 * Filters opener, no `radio` segments and no owners `checkbox`.
 */
import { test, expect } from './base';
import type { Locator, Page, Response } from '@playwright/test';
import { getAdminToken, apiGet, apiPost, pollForCondition } from './api-helpers';
import { ensureAiPluginActive } from './ai-suggestions-fixtures';
import {
    closeGamesFilters,
    lfgSwitch,
    openGamesFilters,
    ownersCheckbox,
    pickPlayers,
    playersRadio,
} from './games-filters';

const HOOK_TIMEOUT_MS = 60_000;

const HINT = 'library-filter-hint';
/** The Discover grid container — `DISCOVER_GRID_TESTID` in the page module. */
const DISCOVER_GRID = 'discover-grid';

/** The activatable player badge's accessible name (`DrawerCard.tsx`). */
const PLAYER_BADGE_PREFIX = 'Filter to games for ';

/**
 * The presets, mirrored from `library-filter.helpers.ts` rather than imported.
 * A smoke test that reads its expectations out of the module under test can
 * only ever agree with it; the duplication is the assertion.
 */
const PRESETS = [
    { key: '5plus', label: '5+', players: 5, openEnded: true },
    { key: '4', label: '4', players: 4, openEnded: false },
    { key: '3', label: '3', players: 3, openEnded: false },
    { key: '2', label: '2', players: 2, openEnded: false },
] as const;

type Preset = (typeof PRESETS)[number];

/** Every preset key, in the order the Players segments render them. */
const CHIP_KEYS = ['2', '3', '4', '5plus'] as const;

interface DiscoverGame {
    id: number;
    name: string;
    playerCount?: { min: number; max: number } | null;
}

/**
 * "supports N" — N falls inside the range; `5+` is the open-ended tail.
 *
 * An EXACT mirror of `supportsPlayerCount` in
 * `web/src/pages/games/library-filter.helpers.ts`. Smoke specs cannot import
 * from `web/src` (nothing under `scripts/smoke` does, and the Playwright
 * transpiler does not resolve it), and a test that read its expectations out
 * of the module under test could only ever agree with it — so the duplication
 * is deliberate, and `expectFilteredGridSupports` is what keeps the two
 * honest: it asserts this mirror against the grid the product actually
 * rendered. Change one, change the other.
 */
function supports(game: DiscoverGame, preset: Preset): boolean {
    const range = game.playerCount;
    if (range == null) return false;
    if (preset.openEnded) return range.max >= preset.players;
    return range.min <= preset.players && range.max >= preset.players;
}

/** A preset that both keeps and drops a discover card, plus one of each. */
interface Corpus {
    preset: Preset;
    kept: DiscoverGame;
    dropped: DiscoverGame;
    /** The agreed corpus the pair came out of — the drift guard reads it. */
    games?: DiscoverGame[];
}

/** A game's range, collapsed to a comparable token. `null` and absent agree. */
function rangeKey(game: DiscoverGame): string {
    const range = game.playerCount;
    return range == null ? 'none' : `${range.min}-${range.max}`;
}

/**
 * Flatten the discover rows to one entry per game id.
 *
 * A game repeats across rows, and the predicate the product applies is
 * per-ROW: `filterDiscoverRows` (`games-page.tsx`) runs `applyLibraryFilters`
 * over each row's own copy. So a spec that dedupes to "first occurrence wins"
 * is asserting a per-game claim about per-row data. Any id whose copies
 * disagree about the range is therefore DROPPED rather than resolved — it
 * cannot support a claim about every card the grid draws for it.
 */
function flatten(rows: { games: DiscoverGame[] }[]): DiscoverGame[] {
    const seen = new Map<number, DiscoverGame>();
    const conflicted = new Set<number>();
    for (const row of rows) {
        for (const game of row.games) {
            const first = seen.get(game.id);
            if (first === undefined) seen.set(game.id, game);
            else if (rangeKey(first) !== rangeKey(game)) conflicted.add(game.id);
        }
    }
    return [...seen.values()].filter((game) => !conflicted.has(game.id));
}

/**
 * The games EVERY payload of one page load agrees about, in the order the
 * payload the grid ended up with lists them. See the header: the load issues
 * two `/games/discover` calls (pre- and post-auth query key) and IGDB
 * enrichment can land between them, so only unanimous rows are fixtures.
 */
function agreedCorpus(payloads: DiscoverGame[][]): DiscoverGame[] {
    const latest = payloads[payloads.length - 1] ?? [];
    return latest.filter((game) =>
        payloads.every((payload) => {
            const seen = payload.find((other) => other.id === game.id);
            return seen !== undefined && rangeKey(seen) === rangeKey(game);
        }),
    );
}

/**
 * The seeded pair, as THIS payload carries it — `null` when either fixture is
 * absent (the seed was truncated) or when the payload's copy disagrees with
 * the seeded range. Taking the games out of the payload rather than trusting
 * the seed response is what keeps the `agreedCorpus` guarantee intact: the
 * expectations still come from rows every payload of the load agreed about.
 */
function fixturePair(
    games: DiscoverGame[],
): { kept: DiscoverGame; dropped: DiscoverGame } | null {
    const seeded = fixtures;
    if (!seeded) return null;
    const kept = games.find((g) => g.id === seeded.partyGameId);
    const dropped = games.find((g) => g.id === seeded.soloGameId);
    return kept && dropped ? { kept, dropped } : null;
}

/**
 * A kept + dropped pair for ONE preset, or null when it cannot discriminate.
 * The seeded pair wins when it discriminates this preset — its ranges are
 * fixed, so it cannot be re-classified mid-load by IGDB enrichment the way a
 * derived pair could. The ambient scan is the fallback.
 */
function corpusFor(games: DiscoverGame[], preset: Preset): Corpus | null {
    const seeded = fixturePair(games);
    if (seeded && supports(seeded.kept, preset) && !supports(seeded.dropped, preset)) {
        return { preset, ...seeded };
    }
    const kept = games.find((g) => supports(g, preset));
    const dropped = games.find((g) => !supports(g, preset));
    return kept && dropped ? { preset, kept, dropped } : null;
}

function pickCorpus(games: DiscoverGame[]): Corpus | null {
    for (const preset of PRESETS) {
        const found = corpusFor(games, preset);
        if (found) return found;
    }
    return null;
}

/**
 * Start recording EVERY `GET /games/discover` this page makes. Returns the
 * awaiter: it settles the bodies already in flight and hands back one flattened
 * payload per call, oldest first. Installed BEFORE `goto` so the pre-auth call
 * cannot slip past it.
 */
function captureDiscover(page: Page): () => Promise<DiscoverGame[][]> {
    const bodies: Promise<DiscoverGame[] | null>[] = [];
    page.on('response', (res: Response) => {
        if (!res.url().includes('/games/discover') || res.status() !== 200) return;
        bodies.push(
            res
                .json()
                .then((body: { rows?: { games: DiscoverGame[] }[] }) => flatten(body.rows ?? []))
                .catch(() => null),
        );
    });
    return async () =>
        (await Promise.all(bodies)).filter((payload): payload is DiscoverGame[] => payload !== null);
}

/**
 * Navigate, and return the corpus every payload of THIS load agrees about —
 * see the time-of-check note in the module header. The `networkidle` barrier
 * is what makes "every payload" true: the page fires the discover call twice
 * (pre- and post-auth query key) and the second is the one the grid keeps, so
 * settling on the first would reintroduce the race this guards against. It is
 * a request barrier, not a sleep — the page is read-only, so idle means the
 * load has genuinely stopped fetching. `resolve` picks the pair out of that
 * corpus; it fails the test loudly rather than skipping when the rendered
 * corpus cannot prove a narrowing.
 */
async function openWithCorpus(
    page: Page,
    url: string,
    resolve: (games: DiscoverGame[]) => Corpus | null,
): Promise<Corpus> {
    const settled = captureDiscover(page);
    await openDiscover(page, url);
    await page.waitForLoadState('networkidle', { timeout: 30_000 });
    const payloads = await settled();
    expect(payloads.length, 'the page made no GET /games/discover call').toBeGreaterThan(0);
    const games = agreedCorpus(payloads);
    const picked = resolve(games);
    expect(
        picked,
        'the payload the grid rendered cannot prove a player preset narrows it',
    ).toBeTruthy();
    return { ...(picked as Corpus), games };
}

/** The `beforeAll` corpus: an availability gate, never an expectation source. */
let apiCorpus: Corpus;
let discoverSize: number;

/** Ids of the two seeded games — see the header. */
interface PlayerCountFixtures {
    soloGameId: number;
    partyGameId: number;
}
let fixtures: PlayerCountFixtures | null = null;
let adminToken: string;

/** Seed (or re-seed) the two fixture games. Idempotent by design. */
async function seedFixtures(token: string): Promise<PlayerCountFixtures> {
    // The fixtures ride an AI-curated discover row, which `/games/discover`
    // omits while the AI plugin is off (ROK-2426). The helper is idempotent
    // and throws on a failed enable, so a plugin problem is named here rather
    // than surfacing later as an unexplained empty corpus.
    await ensureAiPluginActive(token);
    const res = (await apiPost(token, '/admin/test/seed-player-count-games')) as {
        soloGameId?: number;
        partyGameId?: number;
    } | null;
    const soloGameId = res?.soloGameId;
    const partyGameId = res?.partyGameId;
    // A seed that did not return both ids is a broken fixture, not a product
    // failure — say so here rather than letting the gate blame the corpus.
    expect(
        typeof soloGameId === 'number' && typeof partyGameId === 'number',
        `seed-player-count-games returned no fixture ids: ${JSON.stringify(res)}`,
    ).toBe(true);
    return { soloGameId: soloGameId as number, partyGameId: partyGameId as number };
}

/**
 * A card handle in EACH tree: the desktop link and the mobile tile button.
 * Both trees are always mounted — the one the viewport doesn't use is
 * CSS-hidden, not unmounted — so every assertion qualifies on `:visible`.
 */
function cardHandles(page: Page, game: DiscoverGame) {
    const grid = page.getByTestId(DISCOVER_GRID);
    const tile = `button[aria-label=${JSON.stringify(`Research ${game.name}`)}]`;
    /** Every copy the CURRENT viewport shows, whichever tree that is. */
    const shown = grid.locator(`a[href="/games/${game.id}"]:visible, ${tile}:visible`);
    return { shown, visible: shown.first() };
}

async function expectCardShown(page: Page, game: DiscoverGame): Promise<void> {
    await expect(cardHandles(page, game).visible).toBeVisible({ timeout: 20_000 });
}

/**
 * The mirror of `expectCardShown`: gone from the filtered grid the user sees.
 * Counting the hidden tree instead would fail on mobile, where the CSS-hidden
 * desktop carousel still carries the card the mobile grid never displays.
 */
async function expectCardGone(page: Page, game: DiscoverGame): Promise<void> {
    await expect(cardHandles(page, game).shown).toHaveCount(0, { timeout: 20_000 });
}

/**
 * The drift guard: EVERY card the filtered grid still shows must satisfy the
 * predicate, not just the one card the corpus nominated.
 *
 * `expectCardGone` can only ever fail with a count, which says nothing about
 * WHY — the `expected 0, received 3` that sent this file back twice was a
 * correctly-working filter and a mis-derived fixture, and the count could not
 * tell those apart. This reads the rendered grid back, resolves each visible
 * card to its row in the corpus, and names any card the predicate rejects. If
 * this file's mirror of `supportsPlayerCount` and the product's own ever drift,
 * this is the assertion that says which game exposed it.
 *
 * Both trees are covered: the desktop carousel's `/games/:id` link resolves by
 * id, the mobile `DrawerCard` tile by the name in its `Research …` label.
 *
 * A name is NOT a key. The discover payload can carry two different games with
 * the same name (a name-dupe row with `playerCount: null` next to the enriched
 * one — `Grand Theft Auto V` ids 41 and 110 on a fleet env, 2026-09-13), and a
 * `Research …` label cannot say which one the tile is. Resolving the name to
 * the LAST row seen turned a correctly filtered id-41 tile into the offender
 * `"Grand Theft Auto V null"` on every mobile run. So a name resolves to every
 * game that carries it, and the tile is an offender only when NONE of them
 * satisfies the predicate — the product filtered per row, and one of those
 * rows is the card on screen. That fallback is only for a build without the
 * tile's `data-game-id`; with it, both trees resolve by id and a same-name
 * tile from the null row IS reported (Codex P2 on the fix).
 */
async function expectFilteredGridSupports(page: Page, corpus: Corpus): Promise<void> {
    const games = corpus.games ?? [];
    const byToken = new Map<string, DiscoverGame[]>();
    for (const game of games) {
        for (const token of [`id:${game.id}`, `name:${game.name}`]) {
            const seen = byToken.get(token) ?? [];
            // The same game sits in several rows; one row per id is enough.
            if (!seen.some((known) => known.id === game.id)) byToken.set(token, [...seen, game]);
        }
    }
    const tokens = await page
        .getByTestId(DISCOVER_GRID)
        .locator('a[href^="/games/"]:visible, button[aria-label^="Research "]:visible')
        .evaluateAll((els) =>
            els.map((el) => {
                // The mobile tile carries its id since 2026-09-13; the name
                // fallback only serves a build that predates the attribute.
                const id = el.getAttribute('data-game-id');
                if (id) return `id:${id}`;
                const label = el.getAttribute('aria-label');
                if (label?.startsWith('Research ')) return `name:${label.slice('Research '.length)}`;
                return `id:${(el.getAttribute('href') ?? '').replace('/games/', '')}`;
            }),
        );
    expect(tokens.length, 'the filtered grid rendered no cards to check').toBeGreaterThan(0);
    // A token with no row in the corpus is a card this spec cannot speak for
    // (a banner link, a game the agreed corpus excluded) — not an offender.
    const offenders = [...new Set(tokens)]
        .map((token) => byToken.get(token) ?? [])
        .filter((candidates) => candidates.length > 0)
        .filter((candidates) => !candidates.some((game) => supports(game, corpus.preset)))
        .map((candidates) =>
            candidates
                .map((game) => `${game.name}#${game.id} ${JSON.stringify(game.playerCount ?? null)}`)
                .join(' | '),
        );
    expect(
        offenders,
        `the grid filtered to "${corpus.preset.label}" still shows cards the predicate rejects`,
    ).toEqual([]);
}

/** A preset key's label (`5plus` → `5+`) — the segment's accessible name. */
function presetLabel(key: string): string {
    return PRESETS.find((p) => p.key === key)?.label ?? key;
}

/** The Players segment for a preset key, inside the OPEN Filters surface. */
function presetRadio(filters: Locator, key: string): Locator {
    return playersRadio(filters, presetLabel(key));
}

/** The segment the user sees — the radio itself is `sr-only`. */
function presetSegment(filters: Locator, key: string): Locator {
    return presetRadio(filters, key).locator('xpath=..');
}

/** `?players=<key>` present, whatever else the query string carries. */
function playersParam(key: string): RegExp {
    return new RegExp(`[?&]players=${key}(&|$)`);
}

/** Open the Discover tab and fail fast on an error boundary. */
async function openDiscover(page: Page, url = '/games'): Promise<void> {
    await page.goto(url);
    await expect(page.locator('body')).not.toHaveText(/something went wrong/i, {
        timeout: 15_000,
    });
}

test.beforeAll(async () => {
    test.setTimeout(HOOK_TIMEOUT_MS);
    adminToken = await getAdminToken();
    fixtures = await seedFixtures(adminToken);
    // Poll the page's OWN source before any UI assertion (ROK-1156): the
    // expectations below are derived from this payload, so it has to be the
    // payload the grid will render. The condition is the SEEDED pair being
    // visible in it — a discover response that has not yet picked up the row
    // this hook just wrote is exactly the state the poll exists to ride out.
    const discover = await pollForCondition(
        async () => {
            const res = (await apiGet(adminToken, '/games/discover')) as {
                rows?: { games: DiscoverGame[] }[];
            } | null;
            if (!res?.rows?.some((r) => r.games.length > 0)) return null;
            return fixturePair(flatten(res.rows)) ? res : null;
        },
        {
            timeoutMs: 30_000,
            description: 'GET /games/discover carries the seeded player-count fixtures',
        },
    );
    const games = flatten(discover.rows ?? []);
    discoverSize = games.length;
    apiCorpus = pickCorpus(games) as Corpus;
});

// The seed is re-run per test rather than once: `dynamic-categories.smoke.spec`
// truncates `discovery_category_suggestions` in ITS `beforeAll`, and a sibling
// worker running that file can take this one's discover row with it. One
// idempotent POST narrows that window to a single page load.
test.beforeEach(async () => {
    fixtures = await seedFixtures(adminToken);
});

// ---------------------------------------------------------------------------
// Fixture gate — a TEST, not a `beforeAll` throw, so one corpus problem cannot
// abort the file and hide every UI assertion behind it.
// ---------------------------------------------------------------------------

test('fixture: the discover corpus can prove a player preset narrows it', () => {
    expect(discoverSize, 'the discover rows must carry games').toBeGreaterThan(1);
    expect(
        apiCorpus,
        'no preset both keeps and drops a discover card — neither the seeded ' +
            'fixtures nor the ambient corpus can prove narrowing',
    ).toBeTruthy();
    expect(apiCorpus.kept.playerCount, 'the kept fixture needs an IGDB range').toBeTruthy();
    expect(supports(apiCorpus.kept, apiCorpus.preset)).toBe(true);
    expect(supports(apiCorpus.dropped, apiCorpus.preset)).toBe(false);
});

// ---------------------------------------------------------------------------
// The Players segments + owners checkbox, behind the Filters entry
// ---------------------------------------------------------------------------

test.describe('Game Library — the player-count filter', () => {
    test('a preset pick writes the URL, narrows the grid and discloses the drop', async ({
        page,
    }) => {
        const corpus = await openWithCorpus(page, '/games', pickCorpus);
        await expectCardShown(page, corpus.dropped);

        const filters = await openGamesFilters(page);
        for (const key of CHIP_KEYS) await expect(presetSegment(filters, key)).toBeVisible();
        await expect(ownersCheckbox(filters)).toBeVisible();
        await expect(playersRadio(filters, 'Any')).toBeChecked();
        await expect(presetRadio(filters, corpus.preset.key)).not.toBeChecked();
        // The hint discloses a narrowing; with nothing narrowed it must be absent.
        await expect(page.getByTestId(HINT)).toHaveCount(0);

        await pickPlayers(filters, corpus.preset.label);

        await expect(page).toHaveURL(playersParam(corpus.preset.key), { timeout: 10_000 });
        await expect(presetRadio(filters, corpus.preset.key)).toBeChecked();
        await expect(playersRadio(filters, 'Any')).not.toBeChecked();
        // NULL semantics are disclosed, never silent (the ROK-1402 precedent).
        await expect(filters.getByTestId(HINT)).toContainText('player-count');

        // Judge the grid the user sees once the surface is out of the way.
        await closeGamesFilters(page);
        await expectCardShown(page, corpus.kept);
        await expectCardGone(page, corpus.dropped);
        await expectFilteredGridSupports(page, corpus);
    });

    test('reloading the filtered URL reproduces the filtered view', async ({ page }) => {
        // The preset is the `beforeAll` candidate; the kept/dropped pair is
        // re-derived from the payload THIS load rendered, so the expectations
        // and the grid cannot disagree about which card the preset drops.
        const { preset } = apiCorpus;
        const corpus = await openWithCorpus(page, `/games?players=${preset.key}`, (games) =>
            corpusFor(games, preset),
        );

        const filters = await openGamesFilters(page);
        await expect(presetRadio(filters, corpus.preset.key)).toBeChecked();
        await expect(filters.getByTestId(HINT)).toBeVisible();
        await closeGamesFilters(page);
        await expectCardShown(page, corpus.kept);
        await expectCardGone(page, corpus.dropped);
        await expectFilteredGridSupports(page, corpus);
    });

    test('the preset composes with "Players are looking" in one URL', async ({ page }) => {
        const corpus = await openWithCorpus(page, '/games', pickCorpus);
        const filters = await openGamesFilters(page);
        const looking = lfgSwitch(filters);
        await expect(looking).toBeVisible({ timeout: 20_000 });
        await expect(looking).toHaveAttribute('aria-checked', 'false');

        // Two filter writes back-to-back with NO barrier between them. Both
        // writers now resolve their patch against the params most recently
        // WRITTEN (`use-search-param-write.ts`), so a second click landing
        // before React has committed the first is no longer handed a stale
        // `prev` that drops it — the desktop flake of 2026-09-12
        // (`players=5plus` → `?lfg=1`, the preset silently gone) was that race,
        // and it is fixed rather than stepped around. The barrier that used to
        // sit here would hide the very regression this test exists to catch.
        await pickPlayers(filters, corpus.preset.label);
        await looking.click();

        // Both narrowings live in the URL at once.
        await expect(page).toHaveURL(/[?&]lfg=1(&|$)/, { timeout: 10_000 });
        await expect(page).toHaveURL(playersParam(corpus.preset.key));
        await expect(looking).toHaveAttribute('aria-checked', 'true');

        // ROK-1525 B1, as ROK-1659 reshaped it: the `lfg=1` view is built from
        // LFG group rows, which carry neither player-count nor ownership data,
        // so the library fields PAUSE there — disabled under the switch
        // ("the filters below pause while it is on") — rather than staying live
        // over a grid they cannot narrow. The null-semantics hint goes with
        // them: "showing only games with player-count data" would be false.
        await expect(presetRadio(filters, corpus.preset.key)).toBeDisabled();
        await expect(ownersCheckbox(filters)).toBeDisabled();
        await expect(page.getByTestId(HINT)).toHaveCount(0);

        // Leaving the view brings the fields back, still selected: the param
        // was never dropped, only paused while it could not apply.
        await looking.click();
        await expect(page).not.toHaveURL(/[?&]lfg=1(&|$)/, { timeout: 10_000 });
        await expect(presetRadio(filters, corpus.preset.key)).toBeEnabled();
        await expect(presetRadio(filters, corpus.preset.key)).toBeChecked();
        await expect(filters.getByTestId(HINT)).toContainText('player-count');
    });
});

// ---------------------------------------------------------------------------
// The clickable card badge (DrawerCard only — see the module note)
// ---------------------------------------------------------------------------

/** `Filter to games for 5+ players` → the `5plus` preset key. */
function keyFromBadgeLabel(label: string): string {
    const shown = label.slice(PLAYER_BADGE_PREFIX.length).replace(/ players$/, '');
    return PRESETS.find((p) => p.label === shown)?.key ?? shown;
}

test.describe('Game Library — the card player badge as a filter', () => {
    test('a badge click filters the grid without opening the card', async ({ page }) => {
        const corpus = await openWithCorpus(page, '/games', pickCorpus);
        await expectCardShown(page, corpus.kept);

        const badges = page.locator(`button[aria-label^="${PLAYER_BADGE_PREFIX}"]:visible`);

        if (test.info().project.name !== 'mobile') {
            // DELIBERATE SCOPE (slice 4): the desktop carousel is
            // `UnifiedGameCard`, which ROK-1129 unifies and which was left
            // inert. Pinned rather than assumed — if activation ever spreads to
            // that surface, this line is the one that says so.
            await expect(badges).toHaveCount(0);
            // The viewer is not stranded: the Players segments are the control.
            const filters = await openGamesFilters(page);
            await expect(presetSegment(filters, corpus.preset.key)).toBeVisible();
            return;
        }

        const badge = badges.first();
        await expect(badge).toBeVisible({ timeout: 20_000 });
        const key = keyFromBadgeLabel((await badge.getAttribute('aria-label')) ?? '');
        expect(CHIP_KEYS as readonly string[]).toContain(key);

        await badge.click();

        await expect(page).toHaveURL(playersParam(key), { timeout: 10_000 });
        // The card's own click target routes to /games/:id — it must NOT have
        // fired (`e.stopPropagation()` + `preventDefault()`, slice 4).
        await expect(page).not.toHaveURL(/\/games\/\d+/);
        const filters = await openGamesFilters(page);
        await expect(presetRadio(filters, key)).toBeChecked();
        await expect(filters.getByTestId(HINT)).toBeVisible();
    });
});
