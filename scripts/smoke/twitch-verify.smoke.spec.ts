/**
 * Twitch channel verification (ROK-2411) — desktop AND mobile.
 *
 * Approved target: planning-artifacts/specs/ROK-2411.md ("Web", "Test Plan →
 * Playwright") as amended by the ROK-2411 dev brief (Interface table + Web
 * design notes) and the ROK-2410 mockup states 5 (unverified) and 6 (verified).
 *
 * CI has no Twitch credentials and no Twitch account, so the Twitch round trip
 * is stubbed with `page.route`: `GET /auth/twitch/link/available` → available,
 * `POST /auth/twitch/link/start` → a nonce, and the `GET /auth/twitch/link?nonce=`
 * navigation → a 302 straight to the success landing. The row is made really
 * verified for that landing with the DEMO_MODE fixture
 * `POST /admin/test/twitch/verified-link` (it also installs + activates the
 * twitch plugin), so the page reads the real stream-links GET — never a faked
 * one. The real OAuth write is covered by the api integration specs.
 *
 * Each test seeds its own throwaway member (`seed-non-guild-user`, quietDms),
 * resets its verification first and deletes the member at the end, so reruns
 * are stable. No sleeps: every wait is a Playwright assertion or `expect.poll`.
 */
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';
import { TWITCH_LINK_TAKEN_MESSAGE } from '@raid-ledger/contract';
import { test, expect } from './base';
import { API_BASE, apiDelete, apiGet, apiPost, apiPut, getAdminToken } from './api-helpers';
import { signInOnboardedMember } from './browser-session';

interface Member { userId: number; jwt: string }
interface TwitchRow { platform: string; handle: string; verified: boolean }

const SUCCESS_TOAST = 'Twitch channel verified';
const HINT_UNVERIFIED = 'Not verified. Verify to prove the channel is yours and to be announced in Discord when you go live.';
const HINT_VERIFIED = 'Linked to your Twitch account.';
const VERIFICATION_PATH = '/plugins/twitch/stream-links/me/twitch/verification';

let adminToken: string;

/** A Twitch-legal (4–25, [a-z0-9_]) login unique to this project + run. */
function uniqueLogin(testInfo: TestInfo, prefix: string): string {
    const tail = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    return `${prefix}${testInfo.project.name.slice(0, 3)}${tail}`.slice(0, 25);
}

/** A numeric Twitch user id (≤ 20 digits) unique to this run. */
function uniqueTwitchUserId(): string {
    return `${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
}

function baseUrlOf(testInfo: TestInfo): { baseURL?: string } {
    const url = testInfo.project.use.baseURL;
    return url === undefined ? {} : { baseURL: url };
}

/** Seed a fresh member and mint its JWT through a throwaway browser context. */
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

/** Save an UNVERIFIED Twitch link for the member through the ROK-2410 write path. */
async function saveTypedHandle(member: Member, login: string): Promise<void> {
    const row = (await apiPut(member.jwt, '/plugins/twitch/stream-links/me/twitch', { handle: login })) as
        { handle?: unknown };
    expect(row.handle, `PUT twitch link: ${JSON.stringify(row)}`).toBe(login);
}

/** Reset: clear any verification on the member's Twitch row (idempotent, 204). */
async function resetVerification(member: Member): Promise<void> {
    const res = await fetch(`${API_BASE}${VERIFICATION_PATH}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${member.jwt}` },
    });
    expect(res.status, `DELETE ${VERIFICATION_PATH} → ${await res.text()}`).toBe(204);
}

/** DEMO_MODE fixture: mark the member's Twitch row verified as `login`. */
async function seedVerifiedLink(userId: number, login: string, twitchUserId: string): Promise<void> {
    const res = await fetch(`${API_BASE}/admin/test/twitch/verified-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ userId, twitchUserId, login }),
    });
    expect(res.status, `POST /admin/test/twitch/verified-link → ${await res.text()}`).toBe(200);
}

/** The member's Twitch row as the API reports it, or null when absent. */
async function twitchRow(member: Member): Promise<TwitchRow | null> {
    const body = (await apiGet(member.jwt, '/plugins/twitch/stream-links/me')) as { data?: TwitchRow[] } | null;
    return (body?.data ?? []).find((l) => l.platform === 'twitch') ?? null;
}

/** Stub `GET /auth/twitch/link/available` → `{ available: true }` (CI has no Twitch keys). */
async function stubAvailable(page: Page): Promise<void> {
    await page.route('**/auth/twitch/link/available', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ available: true }) }));
}

function isHop(url: URL): boolean {
    return url.pathname.endsWith('/auth/twitch/link') && url.searchParams.has('nonce');
}

function streamingCard(page: Page) {
    return page.locator('#streaming-links');
}

async function openIntegrations(page: Page, member: Member): Promise<void> {
    await signInOnboardedMember(page, member.userId);
    await page.goto('/profile/integrations#streaming-links');
    await expect(streamingCard(page).getByRole('heading', { name: 'Streaming' })).toBeVisible({ timeout: 15_000 });
}

/** The unverified Twitch row (mockup state 5): editable field, hint, Verify button. */
async function expectUnverified(page: Page, login: string): Promise<void> {
    const card = streamingCard(page);
    await expect(card.getByLabel('Twitch', { exact: true })).toHaveValue(login);
    await expect(card.getByLabel('Twitch', { exact: true })).toBeEditable();
    await expect(card.getByText(HINT_UNVERIFIED)).toBeVisible();
    await expect(card.getByTestId('twitch-verify')).toBeVisible();
    await expect(card.getByTestId('twitch-verify')).toHaveText(/Verify with Twitch/);
    await expect(card.getByTestId('twitch-verified')).toHaveCount(0);
}

/** The verified Twitch row (mockup state 6): read-only field, Verified chip, Unlink. */
async function expectVerified(page: Page, login: string): Promise<void> {
    const card = streamingCard(page);
    await expect(card.getByTestId('twitch-verified')).toBeVisible({ timeout: 15_000 });
    await expect(card.getByTestId('twitch-verified')).toHaveText('Verified');
    await expect(card.getByLabel('Twitch', { exact: true })).toHaveValue(login);
    await expect(card.getByLabel('Twitch', { exact: true })).not.toBeEditable();
    await expect(card.getByText(HINT_VERIFIED)).toBeVisible();
    await expect(card.getByTestId('twitch-unlink')).toBeVisible();
    await expect(card.getByTestId('twitch-verify')).toHaveCount(0);
}

test.beforeAll(async () => {
    adminToken = await getAdminToken();
});

test.describe('Twitch verification on /profile/integrations', () => {
    test('P1: Verify with Twitch → stubbed round trip → success toast and a verified, read-only row', async ({ page, browser }, testInfo) => {
        const member = await seedMember(browser, testInfo);
        const login = uniqueLogin(testInfo, 'rltv');
        try {
            await saveTypedHandle(member, login);
            await resetVerification(member);
            await stubAvailable(page);
            await page.route('**/auth/twitch/link/start', (route) => route.request().method() === 'POST'
                ? route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ nonce: `smoke-nonce-${member.userId}`, expiresIn: 120 }),
                })
                : route.fallback());
            await openIntegrations(page, member);
            await expectUnverified(page, login);

            const webOrigin = new URL(page.url()).origin;
            // The hop stands in for Twitch: make the row really verified (DEMO
            // fixture), then 302 to the success landing the callback would send.
            await page.route(isHop, async (route) => {
                await seedVerifiedLink(member.userId, login, uniqueTwitchUserId());
                await route.fulfill({
                    status: 302,
                    headers: {
                        location: `${webOrigin}/profile/integrations?linked=success&provider=twitch#streaming-links`,
                    },
                });
            });
            const startRequest = page.waitForRequest(
                (req) => req.url().includes('/auth/twitch/link/start') && req.method() === 'POST',
            );
            const hopRequest = page.waitForRequest((req) => isHop(new URL(req.url())));

            await streamingCard(page).getByTestId('twitch-verify').click();

            const start = await startRequest;
            expect(await start.headerValue('authorization'), 'start authenticates by Bearer header').toMatch(/^Bearer \S+/);
            const hop = new URL((await hopRequest).url());
            expect(hop.searchParams.get('nonce'), 'the hop carries the minted nonce').toBe(`smoke-nonce-${member.userId}`);
            expect(hop.searchParams.has('token'), 'the hop never carries the session token').toBe(false);

            await page.waitForURL((url) => url.pathname === '/profile/integrations', { timeout: 15_000 });
            await expect(page.locator('[data-sonner-toast]').filter({ hasText: SUCCESS_TOAST })).toBeVisible({ timeout: 10_000 });
            await expectVerified(page, login);
            await expect
                .poll(async () => (await twitchRow(member))?.verified, { message: 'the API reports the row verified' })
                .toBe(true);
        } finally {
            await apiDelete(adminToken, `/users/${member.userId}`).catch(() => undefined);
        }
    });

    test('P2: the TAKEN error landing shows the server copy and the row stays unverified', async ({ page, browser }, testInfo) => {
        const member = await seedMember(browser, testInfo);
        const login = uniqueLogin(testInfo, 'rltt');
        try {
            await saveTypedHandle(member, login);
            await resetVerification(member);
            await stubAvailable(page);
            await signInOnboardedMember(page, member.userId);
            // ROK-2448: the landing carries a code; the web maps it to the fixed copy.
            await page.goto('/profile/integrations?linked=error&provider=twitch&code=twitch_taken#streaming-links');

            const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: TWITCH_LINK_TAKEN_MESSAGE });
            await expect(toast).toBeVisible({ timeout: 15_000 });
            await expect(toast).toContainText(TWITCH_LINK_TAKEN_MESSAGE);
            await expect(page.locator('[data-sonner-toast]').filter({ hasText: SUCCESS_TOAST })).toHaveCount(0);
            await expect(streamingCard(page).getByRole('heading', { name: 'Streaming' })).toBeVisible({ timeout: 15_000 });
            await expectUnverified(page, login);
            expect((await twitchRow(member))?.verified, 'the API still reports the row unverified').toBe(false);
        } finally {
            await apiDelete(adminToken, `/users/${member.userId}`).catch(() => undefined);
        }
    });

    test('P3: a verified row shows Verified + a read-only field; Unlink → confirm → unverified, handle kept', async ({ page, browser }, testInfo) => {
        const member = await seedMember(browser, testInfo);
        const login = uniqueLogin(testInfo, 'rltu');
        try {
            await resetVerification(member);
            await seedVerifiedLink(member.userId, login, uniqueTwitchUserId());
            await stubAvailable(page);
            await openIntegrations(page, member);
            await expectVerified(page, login);

            await streamingCard(page).getByTestId('twitch-unlink').click();
            const dialog = page.getByRole('alertdialog');
            await expect(dialog).toBeVisible();
            await dialog.getByRole('button', { name: /unlink/i }).click();
            await expect(dialog).toBeHidden();
            await expect(
                page.locator('[data-sonner-toast][data-type="success"]').filter({ hasText: 'Twitch channel unlinked' }),
                'Unlink shows the success toast',
            ).toBeVisible({ timeout: 15_000 });

            await expectUnverified(page, login);
            await expect
                .poll(async () => {
                    const row = await twitchRow(member);
                    return row === null ? null : { handle: row.handle, verified: row.verified };
                }, { message: 'the API kept the handle and cleared verification' })
                .toEqual({ handle: login, verified: false });
        } finally {
            await apiDelete(adminToken, `/users/${member.userId}`).catch(() => undefined);
        }
    });
});
