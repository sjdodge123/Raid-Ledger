/**
 * User profile taste-profile section smoke tests (ROK-949).
 *
 * Verifies the `<TasteProfileSection>` rendering on another user's profile:
 *   - "Taste Profile" heading always visible
 *   - Either the radar chart SVG or the empty-state message renders
 *   - When non-empty, an archetype pill is present on the page
 *   - "Show all" partners button (when present) opens a modal
 *   - Page loads without tripping the error boundary
 *
 * Mobile parity: all selectors rely on ARIA roles or text matchers so the
 * suite runs on both the desktop and mobile Playwright projects without
 * skips.  Backend already ships via ROK-948; this suite is TDD-first and
 * expected to fail until ROK-949 implementation lands.
 */
import { test, expect } from './base';
import { TASTE_PROFILE_AXIS_POOL } from '@raid-ledger/contract';

const INTENSITY_TIER_NAMES = [
    'Hardcore',
    'Dedicated',
    'Regular',
    'Casual',
    'Newcomer',
];

/**
 * Navigate to the Players page and follow a user link to reach another
 * user's profile.  Mirrors the helper from `user-profile.smoke.spec.ts`.
 */
async function navigateToUserProfile(
    page: import('@playwright/test').Page,
): Promise<string> {
    await page.goto('/players');
    await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible({
        timeout: 15_000,
    });

    const playerLink = page.locator('a[href*="/users/"]').first();
    await expect(playerLink).toBeVisible({ timeout: 10_000 });

    const href = await playerLink.getAttribute('href');
    expect(href).toBeTruthy();

    // Prefer a link that isn't the currently-logged-in user (/users/41).
    const allLinks = page.locator('a[href*="/users/"]');
    const count = await allLinks.count();
    let targetHref = href!;
    for (let i = 0; i < count; i++) {
        const h = await allLinks.nth(i).getAttribute('href');
        if (h && !h.endsWith('/users/41')) {
            targetHref = h;
            break;
        }
    }

    await page.goto(targetHref);
    // Wait for profile header to mount so taste profile has a chance to
    // fetch and render before assertions run.
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
        timeout: 15_000,
    });
    return targetHref;
}

/**
 * The longest label the archetype enum can compose (42 chars). Uppercased at
 * the header pill's 11px with 0.06em tracking it is ~300px wide, more than the
 * whole ~279px header row of the 375px profile card, so it cannot fit unless
 * the pill truncates.
 */
const LONG_ARCHETYPE = {
    intensityTier: 'Dedicated',
    vectorTitles: ['Last One Standing', 'Nightcrawler'],
    descriptions: { tier: 'Stub tier copy.', titles: ['Stub.', 'Stub.'] },
} as const;

/**
 * Serve every `/users/:id/taste-profile` read with a non-empty profile carrying
 * LONG_ARCHETYPE, so the header pill is deterministic for whichever user the
 * test opens (no seed dependency, no probing).
 */
async function stubLongArchetype(
    page: import('@playwright/test').Page,
): Promise<void> {
    const dimensions = Object.fromEntries(
        TASTE_PROFILE_AXIS_POOL.map((axis, i) => [axis, i === 0 ? 80 : 0]),
    );
    await page.route(/\/users\/(\d+)\/taste-profile(\?.*)?$/, (route) => {
        const url = route.request().url();
        const userIdText = /\/users\/(\d+)\/taste-profile/.exec(url)?.[1];
        if (userIdText === undefined) {
            throw new Error(`taste-profile stub: no user id in ${url}`);
        }
        return route.fulfill({
            json: {
                userId: Number(userIdText),
                dimensions,
                intensityMetrics: { intensity: 60, focus: 50, breadth: 50, consistency: 50 },
                archetype: LONG_ARCHETYPE,
                coPlayPartners: [],
                computedAt: new Date().toISOString(),
            },
        });
    });
}

/**
 * A single-word username far wider than the ~157px name column of a 375px
 * profile card. A word cannot wrap, so it either truncates or overflows.
 */
const LONG_USERNAME = 'ThunderBreakerOfTheEmeraldDream';

/**
 * Rewrite the username of every `/users/:id/profile` read to LONG_USERNAME
 * (real response otherwise), so the header name is deterministic.
 */
async function stubLongUsername(
    page: import('@playwright/test').Page,
): Promise<void> {
    await page.route(/\/users\/\d+\/profile(\?.*)?$/, async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { data: Record<string, unknown> };
        await route.fulfill({
            response,
            json: { ...body, data: { ...body.data, username: LONG_USERNAME } },
        });
    });
}

interface ClipState {
    clipped: boolean;
    textOverflow: string;
    title: string | null;
    text: string;
}

/** Whether the username's box is narrower than its text, and how that is shown. */
async function readNameClip(
    page: import('@playwright/test').Page,
): Promise<ClipState> {
    return page
        .locator('.user-profile-header .user-profile-name')
        .first()
        .evaluate((h1) => {
            const el = h1.querySelector('.user-profile-name__text') ?? h1;
            return {
                clipped: el.scrollWidth > el.clientWidth,
                textOverflow: getComputedStyle(el).textOverflow,
                title: el.getAttribute('title'),
                text: (el.textContent ?? '').trim(),
            };
        });
}

/** Right edge of the radar's archetype pill and of the profile card holding it. */
async function readRadarPillEdges(
    page: import('@playwright/test').Page,
): Promise<{ pillRight: number; cardRight: number }> {
    const pill = page.locator('.taste-radar__title .archetype-pill').first();
    await expect(pill).toBeVisible({ timeout: 15_000 });
    return pill.evaluate((el) => {
        const card = el.closest('.user-profile-card');
        if (!card) throw new Error('radar pill is not inside .user-profile-card');
        return {
            pillRight: el.getBoundingClientRect().right,
            cardRight: card.getBoundingClientRect().right,
        };
    });
}

test.describe('User profile taste section', () => {
    test('renders the "Taste Profile" heading (AC2)', async ({ page }) => {
        await navigateToUserProfile(page);

        // The section heading is always present (empty state and loaded
        // state both render it).  This is the source-of-truth selector
        // for the implementation.
        await expect(
            page.getByRole('heading', { name: 'Taste Profile' }),
        ).toBeVisible({ timeout: 15_000 });
    });

    test('renders either the radar chart or the empty-state message (AC3/AC4)', async ({
        page,
    }) => {
        await navigateToUserProfile(page);

        await expect(
            page.getByRole('heading', { name: 'Taste Profile' }),
        ).toBeVisible({ timeout: 15_000 });

        // Scope to the taste profile section's region so we don't pick up
        // unrelated SVGs elsewhere on the profile page.
        const tasteSection = page
            .locator('section, [data-testid="taste-profile-section"]')
            .filter({
                has: page.getByRole('heading', { name: 'Taste Profile' }),
            })
            .first();

        const radarSvg = tasteSection.locator('svg').first();
        const emptyState = page.getByText(
            'Not enough data yet — play more games!',
            { exact: false },
        );

        // Either the chart is visible OR the empty-state message is.
        const chartOrEmptyState = radarSvg.or(emptyState).first();
        await expect(chartOrEmptyState).toBeVisible({ timeout: 15_000 });
    });

    test('shows an archetype pill when the profile has data (AC1)', async ({
        page,
    }) => {
        await navigateToUserProfile(page);

        await expect(
            page.getByRole('heading', { name: 'Taste Profile' }),
        ).toBeVisible({ timeout: 15_000 });

        // Wait for the section body to settle — either empty-state or a
        // non-empty body must be rendered before we decide which branch
        // of the AC to assert. This avoids a race where the query is
        // still loading when isVisible() runs.
        const emptyState = page.getByText(
            'Not enough data yet — play more games!',
            { exact: false },
        );
        const tierRegex = new RegExp(
            `\\b(${INTENSITY_TIER_NAMES.join('|')})\\b`,
        );
        const archetypeText = page.getByText(tierRegex).first();
        await expect(emptyState.or(archetypeText)).toBeVisible({
            timeout: 15_000,
        });

        // Skip the archetype-pill assertion if the empty state is shown —
        // per spec, empty profiles do NOT render a pill.
        if (await emptyState.isVisible().catch(() => false)) {
            test.info().annotations.push({
                type: 'skip-reason',
                description:
                    'Empty taste profile — no archetype pill expected (AC4).',
            });
            return;
        }

        // Non-empty: exactly one of the 4 intensity tiers must appear in the
        // stacked label (e.g. "Hardcore Raider"). Regex union keeps the
        // test robust to the pill's exact DOM structure (span/badge/pill).
        await expect(archetypeText).toBeVisible({ timeout: 10_000 });
    });

    test('"Show all" partners button opens a modal when present (AC6)', async ({
        page,
    }) => {
        await navigateToUserProfile(page);

        await expect(
            page.getByRole('heading', { name: 'Taste Profile' }),
        ).toBeVisible({ timeout: 15_000 });

        // The "Show all (N)" button only renders when there are more than
        // 3 co-play partners.  Make the assertion conditional so the test
        // is stable across seeded users with varying partner counts.
        const showAllButton = page.getByRole('button', {
            name: /^Show all\s*\(\d+\)$/,
        });
        const hasButton = await showAllButton
            .first()
            .isVisible()
            .catch(() => false);
        if (!hasButton) {
            test.info().annotations.push({
                type: 'skip-reason',
                description:
                    'Seeded user has ≤3 partners — no "Show all" button rendered.',
            });
            return;
        }

        await showAllButton.first().click();

        // Clicking should open a dialog/modal.  Accept either a native
        // role="dialog" or an explicit modal container.
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({ timeout: 5_000 });
    });

    test('header keeps the avatar round, the name truncated and both archetype pills inside the card', async ({
        page,
    }) => {
        // A long archetype label used to squeeze the avatar into an oval and
        // push the pill off a 375px phone. Runs on every project; the mobile
        // one is the regression, pinned to the 375px width it was reported at
        // (Pixel 5 is 393px). The stubbed label is too wide for the 375px row
        // without the fix: either the avatar shrinks (not round) or it holds
        // 96px and the pill's right edge lands past the viewport.
        if (test.info().project.name === 'mobile') {
            await page.setViewportSize({ width: 375, height: 812 });
        }
        await stubLongArchetype(page);
        await stubLongUsername(page);
        const href = await navigateToUserProfile(page);

        const header = page.locator('.user-profile-header').first();
        const pill = header.locator('.archetype-pill');
        await expect(pill, `${href} serves a stubbed archetype, so the header must show its pill`).toBeVisible({
            timeout: 15_000,
        });

        const viewport = page.viewportSize();
        if (!viewport) throw new Error('Playwright page has no viewport size');
        const pillBox = await pill.boundingBox();
        if (!pillBox) throw new Error('archetype pill has no bounding box');
        expect(
            pillBox.x + pillBox.width,
            `pill right edge ${pillBox.x + pillBox.width}px must be within the ${viewport.width}px viewport`,
        ).toBeLessThanOrEqual(viewport.width);

        const avatarBox = await header
            .locator('.user-profile-avatar')
            .boundingBox();
        if (!avatarBox) throw new Error('profile avatar has no bounding box');
        expect(
            Math.round(avatarBox.width),
            `avatar is ${avatarBox.width}x${avatarBox.height} — it must stay round`,
        ).toBe(Math.round(avatarBox.height));

        // A name wider than its column must not be cut off silently: either it
        // fits, or it ends in an ellipsis and carries the full name in `title`.
        const name = await readNameClip(page);
        expect(name.text).toBe(LONG_USERNAME);
        if (name.clipped) {
            expect(name.textOverflow, 'clipped username must end in an ellipsis').toBe('ellipsis');
            expect(name.title, 'clipped username must carry the full name').toBe(LONG_USERNAME);
        }

        // The radar title's large pill must stay inside the profile card.
        const edges = await readRadarPillEdges(page);
        expect(
            edges.pillRight,
            `radar pill right edge ${edges.pillRight}px must be within the card's ${edges.cardRight}px`,
        ).toBeLessThanOrEqual(edges.cardRight);
    });

    test('page loads without the error boundary (AC7)', async ({ page }) => {
        await navigateToUserProfile(page);

        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
            timeout: 15_000,
        });
        await expect(
            page.getByRole('heading', { name: 'Taste Profile' }),
        ).toBeVisible({ timeout: 15_000 });

        await expect(page.locator('body')).not.toHaveText(
            /something went wrong/i,
        );
        await expect(page.getByText('User Not Found')).not.toBeVisible();
    });
});
