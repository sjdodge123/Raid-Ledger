/**
 * Go-live announcement opt-in on the Streaming card (ROK-2412) — desktop AND mobile.
 *
 * Approved target: planning-artifacts/specs/ROK-2412.md "Web opt-in states" +
 * "Test Plan → Playwright", open question 8 (ruled: a one-line hint under an
 * unverified link). The switch lives under the Twitch row ROK-2411 built.
 *
 * Seeding: each test makes its own throwaway member (`seed-non-guild-user`,
 * quietDms) and marks its Twitch link verified with the ROK-2411 DEMO fixture
 * `POST /admin/test/twitch/verified-link` (which also installs + activates the
 * twitch plugin). The typed-link case then clears the verification through the
 * member's own `DELETE …/me/twitch/verification`, leaving an unverified handle.
 * CI has no Twitch keys, so `GET /auth/twitch/link/available` is stubbed
 * `available: true` (the hint is shown only where verification is offered).
 * The opt-in itself goes through the real `PUT …/me/twitch/announce`.
 *
 * No sleeps: every wait is a Playwright assertion, a waitForResponse or `expect.poll`.
 */
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from './base';
import { API_BASE, apiDelete, apiGet, apiPost, getAdminToken } from './api-helpers';
import { signInOnboardedMember } from './browser-session';

interface Member { userId: number; jwt: string }
interface TwitchRow { platform: string; handle: string; verified: boolean; announceOptIn: boolean }

const SWITCH_NAME = 'Announce in Discord when I go live';
/** The row's single hint line (ROK-2411's hint, folded with this story's announce wording). */
const HINT_ANNOUNCE = 'Not verified. Verify to prove the channel is yours and to be announced in Discord when you go live.';
const ANNOUNCE_PATH = '/plugins/twitch/stream-links/me/twitch/announce';
const VERIFICATION_PATH = '/plugins/twitch/stream-links/me/twitch/verification';

let adminToken: string;

function uniqueLogin(testInfo: TestInfo, prefix: string): string {
    const tail = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    return `${prefix}${testInfo.project.name.slice(0, 3)}${tail}`.slice(0, 25);
}

function uniqueTwitchUserId(): string {
    return `${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
}

function baseUrlOf(testInfo: TestInfo): { baseURL?: string } {
    const url = testInfo.project.use.baseURL;
    return url === undefined ? {} : { baseURL: url };
}

async function seedMember(browser: Browser, testInfo: TestInfo): Promise<Member> {
    const seeded = (await apiPost(adminToken, '/admin/test/seed-non-guild-user', { quietDms: true })) as
        { userId?: unknown };
    if (typeof seeded.userId !== 'number') throw new Error(`seed-non-guild-user: ${JSON.stringify(seeded)}`);
    const ctx: BrowserContext = await browser.newContext(baseUrlOf(testInfo));
    try {
        const jwt = await signInOnboardedMember(await ctx.newPage(), seeded.userId);
        return { userId: seeded.userId, jwt };
    } finally {
        await ctx.close();
    }
}

/** DEMO_MODE fixture (ROK-2411): the member's Twitch row verified as `login`, opt-in off. */
async function seedVerifiedLink(userId: number, login: string): Promise<void> {
    const res = await fetch(`${API_BASE}/admin/test/twitch/verified-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ userId, twitchUserId: uniqueTwitchUserId(), login, announceOptIn: false }),
    });
    expect(res.status, `POST /admin/test/twitch/verified-link → ${await res.text()}`).toBe(200);
}

/** The member's own unlink: keeps the handle, clears verification and the opt-in (204). */
async function clearVerification(member: Member): Promise<void> {
    const res = await fetch(`${API_BASE}${VERIFICATION_PATH}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${member.jwt}` },
    });
    expect(res.status, `DELETE ${VERIFICATION_PATH} → ${await res.text()}`).toBe(204);
}

async function twitchRow(member: Member): Promise<TwitchRow | null> {
    const body = (await apiGet(member.jwt, '/plugins/twitch/stream-links/me')) as { data?: TwitchRow[] } | null;
    return (body?.data ?? []).find((l) => l.platform === 'twitch') ?? null;
}

async function stubAvailable(page: Page): Promise<void> {
    await page.route('**/auth/twitch/link/available', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ available: true }) }));
}

function streamingCard(page: Page) {
    return page.locator('#streaming-links');
}

function announceSwitch(page: Page) {
    return streamingCard(page).getByRole('switch', { name: SWITCH_NAME });
}

async function openIntegrations(page: Page): Promise<void> {
    await page.goto('/profile/integrations#streaming-links');
    await expect(streamingCard(page).getByRole('heading', { name: 'Streaming' })).toBeVisible({ timeout: 15_000 });
}

/** Press the switch and wait for the real PUT to answer 200. */
async function toggleAnnounce(page: Page, next: boolean): Promise<void> {
    const put = page.waitForResponse((res) =>
        res.url().endsWith(ANNOUNCE_PATH) && res.request().method() === 'PUT');
    await announceSwitch(page).click();
    const res = await put;
    expect(res.status(), `PUT ${ANNOUNCE_PATH}`).toBe(200);
    expect(res.request().postDataJSON()).toEqual({ announceOptIn: next });
    await expect(announceSwitch(page)).toHaveAttribute('aria-checked', String(next));
    await expect(announceSwitch(page)).toBeEnabled();
}

async function reloadAndExpect(page: Page, checked: boolean): Promise<void> {
    await page.reload();
    await expect(streamingCard(page).getByRole('heading', { name: 'Streaming' })).toBeVisible({ timeout: 15_000 });
    await expect(announceSwitch(page)).toBeVisible({ timeout: 15_000 });
    await expect(announceSwitch(page)).toHaveAttribute('aria-checked', String(checked));
}

test.beforeAll(async () => {
    adminToken = await getAdminToken();
});

test.describe('Go-live announcement opt-in on /profile/integrations', () => {
    test('A1: a verified member turns announcements on and off; each survives a reload', async ({ page, browser }, testInfo) => {
        const member = await seedMember(browser, testInfo);
        try {
            await seedVerifiedLink(member.userId, uniqueLogin(testInfo, 'rlan'));
            await stubAvailable(page);
            await signInOnboardedMember(page, member.userId);
            await openIntegrations(page);

            await expect(streamingCard(page).getByTestId('twitch-verified')).toBeVisible({ timeout: 15_000 });
            await expect(announceSwitch(page)).toBeVisible();
            await expect(announceSwitch(page)).toHaveAttribute('aria-checked', 'false');
            await expect(streamingCard(page).getByText(HINT_ANNOUNCE)).toHaveCount(0);

            await toggleAnnounce(page, true);
            await expect.poll(async () => (await twitchRow(member))?.announceOptIn, { message: 'API reports opt-in on' })
                .toBe(true);
            await reloadAndExpect(page, true);

            await toggleAnnounce(page, false);
            await expect.poll(async () => (await twitchRow(member))?.announceOptIn, { message: 'API reports opt-in off' })
                .toBe(false);
            await reloadAndExpect(page, false);
        } finally {
            await apiDelete(adminToken, `/users/${member.userId}`).catch(() => undefined);
        }
    });

    test('A2: a typed (unverified) Twitch link shows no switch and one combined hint line', async ({ page, browser }, testInfo) => {
        const member = await seedMember(browser, testInfo);
        const login = uniqueLogin(testInfo, 'rlat');
        try {
            await seedVerifiedLink(member.userId, login);
            await clearVerification(member);
            await expect.poll(async () => {
                const row = await twitchRow(member);
                return row === null ? null : { handle: row.handle, verified: row.verified };
            }, { message: 'a typed, unverified Twitch link' }).toEqual({ handle: login, verified: false });

            await stubAvailable(page);
            await signInOnboardedMember(page, member.userId);
            await openIntegrations(page);

            await expect(streamingCard(page).getByLabel('Twitch', { exact: true })).toHaveValue(login, { timeout: 15_000 });
            await expect(streamingCard(page).getByText(HINT_ANNOUNCE)).toBeVisible();
            // One hint line, not two stacked ones (review m4): nothing else mentions being announced.
            await expect(streamingCard(page).getByText(/announced/i)).toHaveCount(1);
            await expect(streamingCard(page).getByTestId('twitch-announce-hint')).toHaveCount(0);
            await expect(streamingCard(page).getByRole('switch', { name: SWITCH_NAME })).toHaveCount(0);
        } finally {
            await apiDelete(adminToken, `/users/${member.userId}`).catch(() => undefined);
        }
    });
});
