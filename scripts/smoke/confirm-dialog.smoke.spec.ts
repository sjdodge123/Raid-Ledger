/**
 * ROK-2344 — ConfirmDialog replaces the browser's confirm(). The native prompt
 * is a silent no-op in embedded panes/webviews, so a delete behind it never
 * ran there. This drives one real flow on desktop and mobile: delete a
 * character from /profile/gaming/characters — Cancel keeps it, Delete removes it.
 *
 * Seeds its own character per run (POST /users/me/characters as the demo
 * admin, game "world-of-warcraft-classic" from the boot seed) and deletes it in `finally`.
 */
import { test, expect } from './base';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { apiDelete, apiGet, apiPost, getAdminToken, pollForCondition } from './api-helpers';
import { isPhoneLayout } from './helpers';

const GAME_SLUG = 'world-of-warcraft-classic';
const DIALOG_TITLE = 'Delete character?';

/** The phone layout hides the inline actions behind the card's kebab. */
async function clickDelete(page: Page, card: Locator, testInfo: TestInfo): Promise<void> {
    if (isPhoneLayout(testInfo)) {
        await card.getByRole('button', { name: 'Character actions' }).click();
        await card.getByTestId('mobile-actions-panel').getByRole('button', { name: 'Delete' }).click();
    } else {
        await card.getByRole('button', { name: 'Delete' }).click();
    }
}

async function characterExists(token: string, id: string): Promise<boolean> {
    const list = (await apiGet(token, '/users/me/characters')) as { data?: Array<{ id: string }> } | null;
    return (list?.data ?? []).some((c) => c.id === id);
}

test('Delete character asks with the themed ConfirmDialog — Cancel keeps it, Delete removes it (ROK-2344)', async ({ page }, testInfo) => {
    const token = await getAdminToken();
    const game = (await apiGet(token, `/games/slug/${GAME_SLUG}`)) as { id?: number } | null;
    test.skip(!game?.id, `"${GAME_SLUG}" is not in this env (boot seed did not run)`);
    const name = `Cd${Date.now().toString(36)}${isPhoneLayout(testInfo) ? 'm' : 'd'}`;
    const created = (await apiPost(token, '/users/me/characters', { gameId: game?.id, name, class: 'Warrior', role: 'tank' })) as { id?: string } | null;
    const id = created?.id;
    if (!id) throw new Error('character create returned no id');
    try {
        await page.goto('/profile/gaming/characters');
        const card = page.locator('div.bg-panel.border-edge.rounded-lg').filter({ hasText: name }).first();
        await expect(card).toBeVisible({ timeout: 15_000 });
        const dialog = page.getByRole('dialog', { name: DIALOG_TITLE });

        await clickDelete(page, card, testInfo);
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText(`Are you sure you want to delete ${name}?`);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(dialog).toBeHidden();
        await expect(card).toBeVisible();
        expect(await characterExists(token, id)).toBe(true);

        await clickDelete(page, card, testInfo);
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Delete' }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByText(name, { exact: true })).toHaveCount(0, { timeout: 15_000 });
        await pollForCondition(async () => (await characterExists(token, id)) ? null : true, {
            description: `character ${name} is deleted`, timeoutMs: 15_000,
        });
    } finally {
        if (await characterExists(token, id)) await apiDelete(token, `/users/me/characters/${id}`);
    }
});
