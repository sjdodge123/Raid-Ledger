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
import { apiGet, apiPost, getAdminToken } from './api-helpers';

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

interface ArchetypeProbe {
    archetype?: unknown;
    dimensions?: Record<string, unknown>;
}

/**
 * First seeded user whose header shows the pill. Mirrors the page's own rule
 * (`useHeaderArchetype` + `isEmptyTasteProfile`): an archetype AND at least
 * one non-zero taste dimension.
 */
async function firstUserWithArchetype(token: string): Promise<number | null> {
    const list = (await apiGet(token, '/users?limit=100')) as
        | { data?: Array<{ id: number }> }
        | Array<{ id: number }>
        | null;
    const users = Array.isArray(list) ? list : (list?.data ?? []);
    for (const user of users) {
        const taste = (await apiGet(
            token,
            `/users/${user.id}/taste-profile`,
        )) as ArchetypeProbe | null;
        const hasSignal = Object.values(taste?.dimensions ?? {}).some(
            (v) => typeof v === 'number' && v !== 0,
        );
        if (taste?.archetype && hasSignal) return user.id;
    }
    return null;
}

/**
 * A user guaranteed to render the header archetype pill. When the seed has
 * none yet, the DEMO_MODE fixture endpoint seeds taste signals (additive —
 * it never deletes) and rebuilds archetypes, then we look again. No pill
 * user after that is a hard failure, never a skip.
 */
async function findUserWithArchetype(): Promise<number> {
    const token = await getAdminToken();
    const existing = await firstUserWithArchetype(token);
    if (existing !== null) return existing;
    await apiPost(token, '/admin/test/reseed-taste-profiles');
    const seeded = await firstUserWithArchetype(token);
    if (seeded === null) {
        throw new Error(
            'No user has a taste archetype even after POST /admin/test/reseed-taste-profiles',
        );
    }
    return seeded;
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

    test('header keeps the avatar round and the archetype pill inside the viewport', async ({
        page,
    }) => {
        // A long archetype label ("Regular Socialite & Companion") used to
        // squeeze the avatar into an oval and push the pill off a 375px
        // phone. Runs on both projects; the mobile one is the regression,
        // pinned to the 375px width it was reported at (Pixel 5 is 393px).
        if (test.info().project.name === 'mobile') {
            await page.setViewportSize({ width: 375, height: 812 });
        }
        const userId = await findUserWithArchetype();
        await page.goto(`/users/${userId}`);

        const header = page.locator('.user-profile-header').first();
        const pill = header.locator('.archetype-pill');
        await expect(pill, `user ${userId} has an archetype, so the header must show its pill`).toBeVisible({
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
