/**
 * ROK-2448 — a crafted `?message=` link can no longer put its own wording in
 * a first-party toast. Link-error landings carry a short `code`; the web shows
 * the fixed copy for it (`web/src/lib/link-error-copy.ts`) or one generic
 * message, and never renders query text.
 */
import { test, expect } from './base';
import { expandLocalLogin } from './helpers';

const HOSTILE = '<b>Your account is locked, call 555-0100</b>';
const HOSTILE_FRAGMENT = '555-0100';
const GENERIC_LINK_ERROR = 'Could not link that account. Please try again.';
const OAUTH_FAILED = 'Login failed. Please try again.';
const q = encodeURIComponent(HOSTILE);

test.describe('Link-error copy is fixed (ROK-2448)', () => {
    test('login ignores a crafted message param', async ({ browser }) => {
        const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        const page = await context.newPage();
        try {
            await page.goto(`/login?error=oauth_failed&message=${q}`);
            const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: OAUTH_FAILED });
            await expect(toast).toBeVisible({ timeout: 15_000 });
            await expandLocalLogin(page);
            await expect(page.locator('#username')).toBeVisible({ timeout: 10_000 });
            await expect(page.getByText(HOSTILE_FRAGMENT)).toHaveCount(0);
        } finally {
            await context.close();
        }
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
