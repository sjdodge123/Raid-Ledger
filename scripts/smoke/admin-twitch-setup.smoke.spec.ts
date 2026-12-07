/**
 * ROK-2415 — Twitch setup works like the other integrations.
 *
 * AC1: the IGDB / Twitch panel shows the SERVER-derived OAuth Redirect URL
 *      (`<api base>/auth/twitch/link/callback`) in a copyable field, and
 *      `http://localhost` appears nowhere on the page.
 * AC2: Admin → Discord → Channels shows one "Stream Announcements Channel"
 *      dropdown; a pick persists across a reload.
 *
 * The Channels page is bot-gated (scripts/smoke/discord-bot-guard.mjs): CI has
 * no bot, so the bot status, the guild text channels and the bindings list are
 * route fixtures. The stream-announce endpoint itself is REAL on desktop (it is
 * not bot-gated and stores any snowflake), so pick → reload → persists is the
 * real round trip; `afterAll` puts the prior value back.
 * Mobile runs in parallel with desktop against the same instance setting, so it
 * stubs the stream endpoint in memory (same precedent as
 * signin-reminder-settings.smoke.spec.ts) and never writes the real setting.
 */
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './base';
import { isPhoneLayout } from './helpers';
import { apiGet, apiPut, getAdminToken } from './api-helpers';

const IGDB_PAGE = '/admin/settings/integrations/igdb';
const CHANNELS_PAGE = '/admin/settings/discord/channels';
const STREAM_CHANNEL_API = '/plugins/twitch/admin/stream-announce-channel';
const LABEL = 'Stream Announcements Channel';
const NONE_LABEL = 'None — go-live posts are off';

/** Two fake guild text channels (snowflake ids the setting accepts). */
const PICK_ID = '241500000000000001';
const FAKE_CHANNELS = [
    { id: PICK_ID, name: 'rok2415-go-live' },
    { id: '241500000000000002', name: 'rok2415-general' },
];

/** The value before this spec ran (desktop only) — restored in afterAll. */
let priorChannelId: string | null = null;

function readChannelId(body: unknown): string | null {
    if (typeof body !== 'object' || body === null || !('channelId' in body)) return null;
    const { channelId } = body;
    return typeof channelId === 'string' ? channelId : null;
}

/** Bot status (connected), guild text channels and an empty bindings list. */
async function stubBotFixtures(page: Page): Promise<void> {
    await page.route((url) => url.pathname.endsWith('/admin/settings/discord-bot'), async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        await route.fulfill({ response: res, json: { ...body, connected: true } });
    });
    await page.route((url) => url.pathname.endsWith('/admin/settings/discord-bot/channels'), async (route) => {
        await route.fulfill({ json: FAKE_CHANNELS });
    });
    await page.route((url) => url.pathname.endsWith('/admin/discord/bindings'), async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        await route.fulfill({ json: { data: [] } });
    });
}

/** Mobile only: an in-memory GET/PUT for the stream channel (survives a reload). */
async function stubStreamChannel(page: Page): Promise<void> {
    let current: string | null = null;
    await page.route((url) => url.pathname.endsWith(STREAM_CHANNEL_API), async (route) => {
        if (route.request().method() === 'PUT') {
            current = readChannelId(route.request().postDataJSON());
            await route.fulfill({ json: { success: true, channelId: current } });
            return;
        }
        await route.fulfill({ json: { channelId: current } });
    });
}

async function openChannels(page: Page, testInfo: TestInfo): Promise<void> {
    await stubBotFixtures(page);
    if (isPhoneLayout(testInfo)) await stubStreamChannel(page);
    await page.goto(CHANNELS_PAGE);
    await expect(page.getByRole('heading', { name: 'Discord Channels' })).toBeVisible({ timeout: 15_000 });
}

test.describe('Admin — IGDB / Twitch OAuth Redirect URL (ROK-2415 AC1)', () => {
    test('shows the server redirect URL in a copyable field and no localhost', async ({ page }) => {
        await page.goto(IGDB_PAGE);
        await expect(page.getByRole('heading', { name: 'IGDB / Twitch' }).first()).toBeVisible({ timeout: 15_000 });

        const field = page.getByRole('textbox', { name: 'OAuth Redirect URL' });
        await field.scrollIntoViewIfNeeded();
        await expect(field).toBeVisible();
        await expect(field).toHaveValue(/\/api\/auth\/twitch\/link\/callback$/, { timeout: 10_000 });
        await expect(field).not.toHaveValue(/localhost/);
        await expect(page.getByRole('button', { name: 'Copy OAuth Redirect URL' })).toBeVisible();
        await expect(page.locator('body')).not.toContainText('http://localhost');
    });
});

test.describe('Admin — Stream Announcements Channel (ROK-2415 AC2)', () => {
    test.beforeAll(async ({}, testInfo) => {
        if (isPhoneLayout(testInfo)) return;
        const token = await getAdminToken();
        priorChannelId = readChannelId(await apiGet(token, STREAM_CHANNEL_API));
        await apiPut(token, STREAM_CHANNEL_API, { channelId: null });
    });

    test.afterAll(async ({}, testInfo) => {
        if (isPhoneLayout(testInfo)) return;
        const token = await getAdminToken();
        await apiPut(token, STREAM_CHANNEL_API, { channelId: priorChannelId });
    });

    test('one dropdown, None by default; a picked channel persists across a reload; None clears it', async ({ page }, testInfo) => {
        await openChannels(page, testInfo);

        const select = page.getByRole('combobox', { name: LABEL });
        await select.scrollIntoViewIfNeeded();
        await expect(select).toBeVisible({ timeout: 10_000 });
        await expect(select).toHaveCount(1);
        await expect(select).toHaveValue('');
        await expect(select.locator('option').first()).toHaveText(NONE_LABEL);

        const savePut = page.waitForResponse((r) => r.url().endsWith(STREAM_CHANNEL_API) && r.request().method() === 'PUT');
        await select.selectOption(PICK_ID);
        expect((await savePut).ok()).toBe(true);

        await page.reload();
        const reloaded = page.getByRole('combobox', { name: LABEL });
        await reloaded.scrollIntoViewIfNeeded();
        await expect(reloaded).toHaveValue(PICK_ID, { timeout: 10_000 });

        const clearPut = page.waitForResponse((r) => r.url().endsWith(STREAM_CHANNEL_API) && r.request().method() === 'PUT');
        await reloaded.selectOption('');
        const cleared = await clearPut;
        expect(cleared.ok()).toBe(true);
        expect(cleared.request().postDataJSON()).toEqual({ channelId: null });

        await page.reload();
        await expect(page.getByRole('combobox', { name: LABEL })).toHaveValue('', { timeout: 10_000 });
    });
});
