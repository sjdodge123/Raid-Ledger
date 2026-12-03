/**
 * ROK-2344 (UX audit T1) — icon-only controls migrated to `IconButton` keep a
 * ≥44×44 hit area on a phone. MOBILE project only — the whole describe is
 * skipped elsewhere with a reason, never passed with zero assertions: the
 * header's "Open menu" and the More drawer's "Close menu" render below 768px
 * only, and the touch-only overlays (`TOUCH_HIT_44`) need `pointer: coarse`,
 * which the Pixel 5 project's touch emulation provides.
 *
 * A pad target (`IconButton` default) is measured by its box; an overlay
 * target (`hitArea="overlay"`, `TOUCH_HIT_44`) by its `::before`, since the
 * box itself stays at the visual size on purpose.
 *
 * Seeds one onboarded member (no admin-only surface is touched) and deletes it
 * afterwards. The game-time stepper (the 24px visual in a 44px pad) is measured
 * in `game-time-blocks.smoke.spec.ts` → "the steppers move the block bounds",
 * which already creates the block it needs.
 */
import type { Browser, Locator } from '@playwright/test';
import { test, expect } from './base';
import { apiDelete, apiPost, getAdminToken } from './api-helpers';
import { signInContextAs, signInOnboardedMember } from './browser-session';
import { isMobile } from './helpers';

const MIN_TAP = 44;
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

/** Fails naming the control and the axis that came up short. */
async function expectTapTarget(control: Locator, name: string): Promise<void> {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    if (!box) throw new Error(`${name} has no bounding box`);
    expect(box.width, `${name} hit width`).toBeGreaterThanOrEqual(MIN_TAP);
    expect(box.height, `${name} hit height`).toBeGreaterThanOrEqual(MIN_TAP);
}

/** Fails naming the control when its `::before` overlay is under 44px (or absent). */
async function expectOverlayTapTarget(control: Locator, name: string): Promise<void> {
    await expect(control).toBeVisible();
    const hit = await control.evaluate((el) => {
        const before = getComputedStyle(el, '::before');
        return { width: parseFloat(before.width), height: parseFloat(before.height), coarse: matchMedia('(pointer: coarse)').matches };
    });
    expect(hit.coarse, 'the mobile project emulates a touch (coarse) pointer').toBe(true);
    expect(hit.width, `${name} ::before hit width`).toBeGreaterThanOrEqual(MIN_TAP);
    expect(hit.height, `${name} ::before hit height`).toBeGreaterThanOrEqual(MIN_TAP);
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

    test('a /games card player-count badge has a 44px touch target (audit L10)', async ({ page }) => {
        await page.goto('/games');
        const badge = page.getByRole('button', { name: /^Filter to games for .+ players$/ }).first();
        await expectOverlayTapTarget(badge, 'player-count badge');
    });

    test('a /players Sources checkbox row is at least 44px (audit L11)', async ({ page }) => {
        await page.goto('/players');
        await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible({ timeout: 15_000 });
        const manual = page.getByRole('checkbox', { name: 'Manual' });
        if (!(await manual.isVisible())) await page.getByRole('button', { name: 'Filters' }).first().click();
        await expectTapTarget(page.locator('label').filter({ has: manual }), 'Sources "Manual" row');
    });
});
