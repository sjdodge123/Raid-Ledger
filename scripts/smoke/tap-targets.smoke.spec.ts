/**
 * ROK-2344 (UX audit T1) — icon-only controls migrated to `IconButton` keep a
 * ≥44×44 hit area on a phone. MOBILE project only: the header's "Open menu"
 * and the More drawer's "Close menu" render below 768px only.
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

test.beforeAll(async ({ browser }) => {
    adminToken = await getAdminToken();
    await seedMember(browser);
});

test.afterAll(async () => {
    if (memberId !== null) await apiDelete(adminToken, `/users/${memberId}`).catch(() => undefined);
    memberId = null;
});

test.describe('Tap targets — IconButton (ROK-2344)', () => {
    test.beforeEach(async ({ page }) => {
        test.skip(!isMobile(test.info()), 'The header menu and More drawer render below 768px only — the mobile project');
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
});
