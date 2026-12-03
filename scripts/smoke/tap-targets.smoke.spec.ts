/**
 * ROK-2344 (UX audit T1) — icon-only controls migrated to `IconButton` keep a
 * ≥44×44 hit area on a phone. MOBILE project only — the whole describe is
 * skipped elsewhere with a reason, never passed with zero assertions: the
 * header's "Open menu" and the More drawer's "Close menu" render below 768px
 * only, and the touch-only overlays (`TOUCH_HIT_44`) need `pointer: coarse`,
 * which the Pixel 5 project's touch emulation provides.
 *
 * Pad vs overlay measurement lives in `tap-target-helpers.ts`.
 *
 * Seeds one onboarded member (no admin-only surface is touched) and deletes it
 * afterwards. The two /games badge tests also re-run the idempotent
 * `POST /admin/test/seed-player-count-games` (ROK-1525) first: GitHub CI's
 * seeded DB has no IGDB player counts, so without it no /games card carries a
 * player-count pill there. Its `2-5` fixture game rides an approved `fixed`
 * discovery row onto /games on ANY env; like `library-filters.smoke.spec.ts`
 * it is upserted by name, never torn down, and re-seeded per test because
 * `dynamic-categories.smoke.spec.ts` truncates that row. The game-time stepper (a 24px visual with a 44px overlay) is measured
 * in `game-time-blocks.smoke.spec.ts` → "the steppers move the block bounds",
 * which already creates the block it needs.
 */
import type { Browser, Locator, Page } from '@playwright/test';
import { test, expect } from './base';
import { apiDelete, apiGet, apiPost, getAdminToken } from './api-helpers';
import { signInAsAdmin, signInContextAs, signInOnboardedMember } from './browser-session';
import { isMobile } from './helpers';
import { expectOverlayTapTarget, expectTapTarget } from './tap-target-helpers';

let adminToken = '';
let memberId: number | null = null;

async function seedMember(browser: Browser): Promise<void> {
    const user = (await apiPost(adminToken, '/admin/test/seed-non-guild-user', { quietDms: true })) as { userId?: number };
    if (typeof user.userId !== 'number') throw new Error(`seed-non-guild-user: ${JSON.stringify(user)}`);
    memberId = user.userId; // claimed before anything can throw, so afterAll deletes it
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
        await signInOnboardedMember(await context.newPage(), user.userId);
    } finally {
        await context.close();
    }
}

const PLAYERS_BADGE = /^Filter to games for .+ players$/;

/** Upsert the ROK-1525 player-count fixtures, so a /games card has a player-count pill on any env. */
async function seedPlayerCountCard(): Promise<void> {
    const res = (await apiPost(adminToken, '/admin/test/seed-player-count-games')) as { partyGameId?: number } | null;
    if (typeof res?.partyGameId !== 'number') throw new Error(`seed-player-count-games: ${JSON.stringify(res)}`);
}

/** Open /games once the fixture is in, and wait for a card's player-count pill. */
async function openGamesWithPlayersBadge(page: Page): Promise<Locator> {
    await seedPlayerCountCard();
    await page.goto('/games');
    const players = page.getByRole('button', { name: PLAYERS_BADGE }).first();
    await expect(players).toBeVisible({ timeout: 20_000 });
    return players;
}
const OWNERS_BADGE = /^Filter to games at least \d+ members own$/;

/** The first owners badge whose card's player-count badge sits on a lower line, or null. */
async function findOwnersBadgeAbovePlayers(owners: Locator): Promise<Locator | null> {
    for (const badge of (await owners.all()).slice(0, 40)) {
        const drop = await badge.evaluate((el) => {
            let row = el.parentElement;
            const isPlayers = (n: Element): boolean => /^Filter to games for .+ players$/.test(n.getAttribute('aria-label') ?? '');
            while (row && ![...row.querySelectorAll('[aria-label]')].some(isPlayers)) row = row.parentElement;
            const players = row ? [...row.querySelectorAll('[aria-label]')].find(isPlayers) : undefined;
            return players ? players.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
        });
        if (drop !== null && drop > 10) return badge; // pills are 20px tall: a new line is ≥ 20px down
    }
    return null;
}

test.describe('Tap targets — IconButton and dense chips (ROK-2344)', () => {
    test.beforeAll(async ({ browser }, testInfo) => {
        test.skip(!isMobile(testInfo), 'Phone-only surfaces and touch-only (pointer: coarse) overlays — the mobile project');
        adminToken = await getAdminToken();
        await seedMember(browser);
    });

    test.afterAll(async () => {
        if (memberId !== null) await apiDelete(adminToken, `/users/${memberId}`).catch(() => undefined);
        memberId = null;
    });

    test.beforeEach(async ({ page }) => {
        if (memberId === null) throw new Error('expected beforeAll to have seeded a member');
        await signInContextAs(page.context(), memberId);
    });

    test('the header "Open menu" and the More drawer "Close menu" are at least 44px', async ({ page }) => {
        await page.goto('/events');
        const openMenu = page.getByRole('button', { name: 'Open menu' });
        await expectTapTarget(openMenu, 'Open menu');
        await openMenu.click();
        const drawer = page.getByTestId('more-drawer-panel');
        await expect(drawer).toHaveAttribute('role', 'dialog');
        await expectTapTarget(drawer.getByRole('button', { name: 'Close menu' }), 'Close menu');
    });

    test('a /games card player-count badge owns its 44px touch target (audit L10)', async ({ page }) => {
        await expectOverlayTapTarget(await openGamesWithPlayersBadge(page), 'player-count badge');
    });

    test('a /games owners badge wrapped above its player-count badge keeps its taps (audit L10)', async ({ page }) => {
        await openGamesWithPlayersBadge(page);
        // The case that used to break: the owners pill on one line and the
        // player pill wrapped onto the next, whose later-painted overlay took
        // the owners pill's taps. A card with both on ONE line proves nothing,
        // so only a wrapped pair is measured — and a seed without one is a
        // visible skip with its reason, never a silent pass.
        const wrapped = await findOwnersBadgeAbovePlayers(page.getByRole('button', { name: OWNERS_BADGE }));
        test.skip(wrapped === null, 'no /games card in this seed has its owners pill on a line above its player-count pill');
        if (wrapped) await expectOverlayTapTarget(wrapped, 'owners badge (wrapped above the player-count badge)');
    });

    test('a /players Sources checkbox row is at least 44px (audit L11)', async ({ page }) => {
        await page.goto('/players');
        await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible({ timeout: 15_000 });
        const manual = page.getByRole('checkbox', { name: 'Manual' });
        if (!(await manual.isVisible())) await page.getByRole('button', { name: 'Filters' }).first().click();
        await expectTapTarget(page.locator('label').filter({ has: manual }), 'Sources "Manual" row');
    });
});

const REMOVE_INVITEE = /^Remove /;

/** An active lineup with at least `min` invitees, or null. */
async function findLineupWithInvitees(token: string, min: number): Promise<number | null> {
    const active = (await apiGet(token, '/lineups/active')) as Array<{ id: number }> | null;
    for (const { id } of active ?? []) {
        const detail = (await apiGet(token, `/lineups/${id}`)) as { invitees?: unknown[] } | null;
        if ((detail?.invitees?.length ?? 0) >= min) return id;
    }
    return null;
}

/** The first remove × with another remove × on the next wrapped row within 44px sideways, or null. */
async function findStackedRemovePair(buttons: Locator): Promise<[Locator, Locator] | null> {
    const all = await buttons.all();
    const boxes = await Promise.all(all.map((b) => b.boundingBox()));
    for (const [i, a] of boxes.entries()) {
        for (const [j, b] of boxes.entries()) {
            if (!a || !b || i === j) continue;
            const down = b.y - a.y;
            const sideways = Math.abs(b.x + b.width / 2 - (a.x + a.width / 2));
            const upper = all[i];
            const lower = all[j];
            if (down > 10 && down < 88 && sideways < 44 && upper && lower) return [upper, lower];
        }
    }
    return null;
}

test.describe('Tap targets — lineup invitee pills (ROK-2344)', () => {
    test('a remove × on a wrapped invitee row keeps its taps from the row below', async ({ page }, testInfo) => {
        test.skip(!isMobile(testInfo), 'Wrapped invitee pills are measured on the phone — the mobile project');
        const lineupId = await findLineupWithInvitees(await getAdminToken(), 2);
        test.skip(lineupId === null, 'no active lineup in this seed has two or more invitees');
        await signInAsAdmin(page.context());
        await page.goto(`/community-lineup/${lineupId}`);
        await expect(page.getByTestId('invitee-list')).toBeVisible({ timeout: 15_000 });
        // Only two × stacked on consecutive wrapped rows prove the row gap;
        // a seed whose pills fit one row is a visible skip, never a silent pass.
        const pair = await findStackedRemovePair(page.getByRole('button', { name: REMOVE_INVITEE }));
        test.skip(pair === null, 'no two invitee remove buttons sit stacked on consecutive wrapped rows');
        if (!pair) return;
        await expectOverlayTapTarget(pair[0], 'invitee remove × (upper row)');
        await expectOverlayTapTarget(pair[1], 'invitee remove × (lower row)');
    });
});
