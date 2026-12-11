/**
 * ROK-2451 — an OS light/dark switch repaints the whole page in one frame.
 *
 * Before the fix the global `*` colour transition (index.css) crossfaded every
 * element for 150 ms while the header and phone tab bar (inline
 * `transition: transform …`) snapped, so the page looked half-repainted. Now
 * theme-snap.ts puts `data-theme-switching` on <html> for one painted frame and
 * index.css turns every transition off under it.
 *
 * The sample is taken in a MutationObserver callback on `data-scheme`, i.e. in
 * the same task as the theme write and before the next frame — the exact moment
 * a crossfade would start. Settling is polled, never slept.
 */
import type { Page } from '@playwright/test';
import { test, expect } from './base';
import {
    DARK_THEME_KEY,
    LIGHT_THEME_KEY,
    PREFERENCES_ROUTE,
    THEME_MODE_KEY,
    gotoWithPinnedPreferences,
    isPreferencesRead,
} from './axe-contrast';

const SNAP_ATTR = 'data-theme-switching';
/** The registry defaults (web/src/stores/theme-registry.ts) — they render `data-scheme` light/dark. */
const LIGHT_THEME_ID = 'default-light';
const DARK_THEME_ID = 'default-dark';

/**
 * Pin the signed-in user's server-side theme to `auto` with the default light
 * and dark themes, so the OS scheme alone decides `data-scheme` — a custom theme
 * the shared test user saved can never answer for either side.
 */
function pinAutoPreferences(body: unknown): unknown {
    if (typeof body !== 'object' || body === null) return body;
    const data = (body as { data?: unknown }).data;
    if (typeof data !== 'object' || data === null) return body;
    return { ...body, data: { ...data, themeMode: 'auto', lightTheme: LIGHT_THEME_ID, darkTheme: DARK_THEME_ID } };
}

const bodyTransitionDuration = (page: Page) =>
    page.evaluate(() => getComputedStyle(document.body).transitionDuration);

test.describe('theme snap on an OS light/dark switch (ROK-2451)', () => {
    test.afterEach(async ({ page }) => {
        await page.unrouteAll({ behavior: 'wait' });
    });

    test('every surface repaints at once, then transitions come back', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
        await page.route(PREFERENCES_ROUTE, async (route) => {
            if (!isPreferencesRead(route.request().url(), route.request().method())) return route.fallback();
            const response = await route.fetch();
            await route.fulfill({ response, json: pinAutoPreferences(await response.json()) });
        });
        await page.addInitScript(
            ([modeKey, lightKey, darkKey, lightId, darkId]) => {
                localStorage.setItem(modeKey, 'auto');
                localStorage.setItem(lightKey, lightId);
                localStorage.setItem(darkKey, darkId);
            },
            [THEME_MODE_KEY, LIGHT_THEME_KEY, DARK_THEME_KEY, LIGHT_THEME_ID, DARK_THEME_ID] as const,
        );

        // Waits for the pinned preferences read, so a late server theme sync cannot overtake the sample.
        await gotoWithPinnedPreferences(page, '/events', 'auto');
        await expect(page.locator('header').first()).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('html')).toHaveAttribute('data-scheme', 'dark');
        await expect.poll(() => page.evaluate((a) => document.documentElement.hasAttribute(a), SNAP_ATTR)).toBe(false);
        const normalDuration = await bodyTransitionDuration(page);
        expect(normalDuration, 'the global colour transition is on before the switch').not.toBe('0s');

        await page.evaluate((attr) => {
            const html = document.documentElement;
            const observer = new MutationObserver(() => {
                if (html.getAttribute('data-scheme') !== 'light') return;
                observer.disconnect();
                const fading = document.getAnimations().filter((a) =>
                    a instanceof CSSTransition
                    && (a.transitionProperty === 'color' || a.transitionProperty === 'background-color')).length;
                document.body.dataset.snapSample = JSON.stringify({
                    marked: html.hasAttribute(attr),
                    bodyTransitionDuration: getComputedStyle(document.body).transitionDuration,
                    colourTransitionsRunning: fading,
                });
            });
            observer.observe(html, { attributes: true, attributeFilter: ['data-scheme'] });
        }, SNAP_ATTR);

        await page.emulateMedia({ colorScheme: 'light' });
        await expect(page.locator('html')).toHaveAttribute('data-scheme', 'light');
        await expect.poll(() => page.evaluate(() => document.body.dataset.snapSample ?? null)).not.toBeNull();
        const raw = await page.evaluate(() => document.body.dataset.snapSample ?? '{}');
        expect(JSON.parse(raw), 'at the moment the scheme flips, no element may crossfade').toEqual({
            marked: true,
            bodyTransitionDuration: '0s',
            colourTransitionsRunning: 0,
        });

        await expect.poll(() => page.evaluate((a) => document.documentElement.hasAttribute(a), SNAP_ATTR)).toBe(false);
        await expect.poll(() => bodyTransitionDuration(page)).toBe(normalDuration);
    });
});
