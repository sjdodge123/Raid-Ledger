/**
 * ROK-2448 — a crafted `?message=` link can no longer put its own wording in
 * a first-party toast. Link-error landings carry a short `code`; the web shows
 * the fixed copy for it (`web/src/lib/link-error-copy.ts`) or one generic
 * message, and never renders query text.
 */
import { test, expect } from './base';

const HOSTILE = '<b>Your account is locked, call 555-0100</b>';
const HOSTILE_FRAGMENT = '555-0100';
const GENERIC_LINK_ERROR = 'Could not link that account. Please try again.';
const DISCORD_TAKEN = 'This Discord account is already linked to another user';
const q = encodeURIComponent(HOSTILE);

test.describe('Link-error copy is fixed (ROK-2448)', () => {
    // Fails on main: main toasts the `message` param verbatim on this landing.
    test('profile linked=error toasts the fixed copy for its code, never the message param', async ({ page }) => {
        await page.goto(`/profile/integrations?linked=error&code=discord_taken&message=${q}`);
        const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: DISCORD_TAKEN });
        await expect(toast).toBeVisible({ timeout: 15_000 });
        await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible({ timeout: 15_000 });
        await expect(page.getByText(HOSTILE_FRAGMENT)).toHaveCount(0);
    });

    for (const flag of ['linked', 'steam'] as const) {
        test(`profile ${flag}=error toasts the generic copy, never the message param`, async ({ page }) => {
            await page.goto(`/profile/integrations?${flag}=error&message=${q}`);
            const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: GENERIC_LINK_ERROR });
            await expect(toast).toBeVisible({ timeout: 15_000 });
            await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible({ timeout: 15_000 });
            await expect(page.getByText(HOSTILE_FRAGMENT)).toHaveCount(0);
        });
    }
});
