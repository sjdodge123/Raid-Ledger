/**
 * Streaming links + Twitch live badge (ROK-2410) — desktop AND mobile.
 *
 * Approved target: planning-artifacts/specs/ROK-2410.md ("Web", "Test plan",
 * "Operator rulings") and planning-artifacts/design-rok-2410/mockup.html
 * (options A): a "Streaming" card on /profile/integrations (anchor
 * `#streaming-links`, fields labelled Twitch / YouTube / Kick, one Save),
 * an icon row of external links in another member's profile header, and the
 * LIVE pill as an external link named
 * "<name> is live on Twitch. Watch (opens in a new tab)" on the profile, a
 * Players card and an event roster row.
 *
 * Fixtures: two throwaway members per project (`seed-non-guild-user`,
 * quietDms) — an "editor" who drives the Streaming card, and a "streamer"
 * whose links/live state the admin (default storageState) views. Live state
 * is seeded with the DEMO_MODE fixture `POST /admin/test/twitch/live`
 * `{ userId, live, login }`; CI has no Twitch keys, so the fixture path is
 * the only way the badge can render. No sleeps: every wait is a Playwright
 * assertion or `expect.poll`.
 */
import type { Browser, BrowserContext, Locator, Page, TestInfo } from '@playwright/test';
import { test, expect } from './base';
import {
    API_BASE,
    apiDelete,
    apiGet,
    apiPatch,
    apiPost,
    apiPut,
    getAdminToken,
} from './api-helpers';
import { signInOnboardedMember } from './browser-session';

interface Member { userId: number; username: string; jwt: string }

const LIVE_NAME = (name: string) => `${name} is live on Twitch. Watch (opens in a new tab)`;
const ANON = { storageState: { cookies: [], origins: [] } };
/** `TWITCH_LIVE_REFETCH_MS` in web/src/plugins/twitch/use-twitch-live.ts (the badge query's refetchInterval). */
const LIVE_REFETCH_MS = 120_000;

let adminToken: string;
let streamer: Member;
let handle: string;
const eventIds: number[] = [];

/** A Twitch-legal (4–25, [a-z0-9_]) handle unique to this project + run. */
function uniqueHandle(testInfo: TestInfo, prefix: string): string {
    const tail = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    return `${prefix}${testInfo.project.name.slice(0, 3)}${tail}`.slice(0, 25);
}

function baseUrlOf(testInfo: TestInfo): { baseURL?: string } {
    const url = testInfo.project.use.baseURL;
    return url === undefined ? {} : { baseURL: url };
}

/** Seed a fresh member and mint its JWT through a throwaway browser context. */
async function seedMember(browser: Browser, testInfo: TestInfo): Promise<Member> {
    const seeded = (await apiPost(adminToken, '/admin/test/seed-non-guild-user', { quietDms: true })) as
        { userId?: unknown; discordId?: unknown };
    if (typeof seeded.userId !== 'number' || typeof seeded.discordId !== 'string') {
        throw new Error(`seed-non-guild-user: ${JSON.stringify(seeded)}`);
    }
    const ctx: BrowserContext = await browser.newContext(baseUrlOf(testInfo));
    try {
        const jwt = await signInOnboardedMember(await ctx.newPage(), seeded.userId);
        return { userId: seeded.userId, username: `non-guild-${seeded.discordId}`, jwt };
    } finally {
        await ctx.close();
    }
}

/** DEMO_MODE fixture: put the user in (or take them out of) the live set. */
async function seedTwitchLive(userId: number, live: boolean, login: string): Promise<void> {
    const res = await fetch(`${API_BASE}/admin/test/twitch/live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ userId, live, login }),
    });
    expect(res.status, `POST /admin/test/twitch/live → ${await res.text()}`).toBeLessThan(300);
}

/** The LIVE badge link for `name` inside `scope` (role locators skip `display:none` elements). */
function liveBadge(scope: Page | Locator, name: string) {
    return scope.getByRole('link', { name: LIVE_NAME(name), exact: true });
}

/**
 * The Players card for `name` that the viewer actually sees: `/players` mounts
 * the desktop and the mobile grid at every width and CSS hides one
 * (players-page.tsx:54-55). Picking the visible card, not one by `isMobile`,
 * keeps this right on the tablet project too (touch device, 810px wide).
 */
function playersCard(page: Page, name: string): Locator {
    return page
        .locator('[data-testid="desktop-player-card"], [data-testid="mobile-player-card"]')
        .filter({ has: page.getByRole('link', { name, exact: true }) })
        .filter({ visible: true });
}

async function expectExternal(link: Locator, href: string): Promise<void> {
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /(?=.*\bnoopener\b)(?=.*\bnoreferrer\b)/);
}

test.beforeAll(async ({ browser }, testInfo) => {
    adminToken = await getAdminToken();
    streamer = await seedMember(browser, testInfo);
    handle = uniqueHandle(testInfo, 'rlsm');
    // Seed the streamer's three links through the API (AC1 write path).
    const twitch = (await apiPut(streamer.jwt, '/plugins/twitch/stream-links/me/twitch', {
        handle: `https://www.twitch.tv/${handle.toUpperCase()}`,
    })) as { handle?: unknown };
    expect(twitch.handle, `PUT twitch link: ${JSON.stringify(twitch)}`).toBe(handle);
    await apiPut(streamer.jwt, '/plugins/twitch/stream-links/me/youtube', { handle: `@${handle}` });
    await apiPut(streamer.jwt, '/plugins/twitch/stream-links/me/kick', { handle });
});

test.afterAll(async () => {
    if (streamer) await seedTwitchLive(streamer.userId, false, handle).catch(() => undefined);
    for (const id of eventIds.splice(0)) await apiDelete(adminToken, `/events/${id}`).catch(() => undefined);
    if (streamer) await apiDelete(adminToken, `/users/${streamer.userId}`).catch(() => undefined);
});

test.describe('Streaming card on /profile/integrations', () => {
    test('add three links → each field shows the canonical handle', async ({ page, browser }, testInfo) => {
        const editor = await seedMember(browser, testInfo);
        const mine = uniqueHandle(testInfo, 'rled');
        await signInOnboardedMember(page, editor.userId);
        await page.goto('/profile/integrations#streaming-links');

        const card = page.locator('#streaming-links');
        await expect(card.getByRole('heading', { name: 'Streaming' })).toBeVisible({ timeout: 15_000 });
        await card.getByLabel('Twitch', { exact: true }).fill(`https://twitch.tv/${mine.toUpperCase()}`);
        await card.getByLabel('YouTube', { exact: true }).fill(`https://www.youtube.com/@${mine}`);
        await card.getByLabel('Kick', { exact: true }).fill(`https://kick.com/${mine}`);
        await card.getByRole('button', { name: 'Save' }).click();

        await expect(card.getByLabel('Twitch', { exact: true })).toHaveValue(mine);
        await expect(card.getByLabel('YouTube', { exact: true })).toHaveValue(`@${mine}`);
        await expect(card.getByLabel('Kick', { exact: true })).toHaveValue(mine);
        await expect
            .poll(async () => {
                const body = (await apiGet(editor.jwt, '/plugins/twitch/stream-links/me')) as
                    { data?: { platform: string; handle: string }[] } | null;
                return (body?.data ?? []).map((l) => `${l.platform}:${l.handle}`);
            }, { message: 'the three links persisted' })
            .toEqual([`twitch:${mine}`, `youtube:@${mine}`, `kick:${mine}`]);
        await apiDelete(adminToken, `/users/${editor.userId}`).catch(() => undefined);
    });

    test('an invalid Kick handle shows the field error and is not saved', async ({ page, browser }, testInfo) => {
        const editor = await seedMember(browser, testInfo);
        await signInOnboardedMember(page, editor.userId);
        await page.goto('/profile/integrations#streaming-links');

        const card = page.locator('#streaming-links');
        const kick = card.getByLabel('Kick', { exact: true });
        await expect(kick).toBeVisible({ timeout: 15_000 });
        await kick.fill('bad name');
        await card.getByRole('button', { name: 'Save' }).click();

        await expect(kick).toHaveAttribute('aria-invalid', 'true');
        await expect(card.getByRole('alert')).toContainText(/Kick/);
        const body = (await apiGet(editor.jwt, '/plugins/twitch/stream-links/me')) as { data?: unknown[] } | null;
        expect(body, 'GET stream-links/me answered').not.toBeNull();
        expect(body?.data, 'no Kick row was stored').toEqual([]);
        await apiDelete(adminToken, `/users/${editor.userId}`).catch(() => undefined);
    });
});

test.describe('Another member\'s profile', () => {
    test('shows the three channel icons as external links', async ({ page }) => {
        await page.goto(`/users/${streamer.userId}`);
        await expect(page.getByRole('heading', { level: 1, name: streamer.username })).toBeVisible({ timeout: 15_000 });
        await expectExternal(page.locator(`a[href="https://www.twitch.tv/${handle}"]`).first(), `https://www.twitch.tv/${handle}`);
        await expectExternal(page.locator(`a[href="https://www.youtube.com/@${handle}"]`), `https://www.youtube.com/@${handle}`);
        await expectExternal(page.locator(`a[href="https://kick.com/${handle}"]`), `https://kick.com/${handle}`);
    });
});

test.describe('LIVE badge', () => {
    test('seeded live → badge link on the profile, a Players card and an event roster row', async ({ page }) => {
        await seedTwitchLive(streamer.userId, true, handle);
        const url = `https://www.twitch.tv/${handle}`;

        await page.goto(`/users/${streamer.userId}`);
        const profileBadge = liveBadge(page, streamer.username);
        await expect(profileBadge).toBeVisible({ timeout: 15_000 });
        await expectExternal(profileBadge, url);

        await page.goto('/players');
        // Desktop and mobile search boxes are both mounted with this name; the role engine skips the hidden one.
        const search = page.getByRole('searchbox', { name: 'Search players', exact: true });
        await expect(search).toBeVisible({ timeout: 15_000 });
        await search.fill(streamer.username);
        const cardBadge = liveBadge(playersCard(page, streamer.username), streamer.username);
        await expect(cardBadge).toBeVisible({ timeout: 15_000 });
        await expectExternal(cardBadge, url);

        const start = new Date(Date.now() + 2 * 86_400_000);
        const event = (await apiPost(adminToken, '/events', {
            title: `smoke-stream-live-${streamer.userId}-${Date.now()}`,
            startTime: start.toISOString(),
            endTime: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
            maxAttendees: 10,
            slotConfig: { type: 'mmo', tank: 1, healer: 1, dps: 3, flex: 0, bench: 0 },
        })) as { id?: unknown };
        if (typeof event.id !== 'number') throw new Error(`POST /events: ${JSON.stringify(event)}`);
        eventIds.push(event.id);
        await apiPost(streamer.jwt, `/events/${event.id}/signup`, {});
        await apiPatch(adminToken, `/events/${event.id}/roster`, {
            assignments: [{ userId: streamer.userId, slot: 'dps', position: 1, isOverride: false }],
        });
        await page.goto(`/events/${event.id}`);
        await expect(page.getByRole('heading', { name: /Roster Slots/i })).toBeVisible({ timeout: 15_000 });
        // One roster on the page (EventDetailRosterSlot.tsx:67, RosterSlot.tsx:99): a strict, visible match.
        const rosterBadge = liveBadge(page, streamer.username);
        await expect(rosterBadge).toBeVisible({ timeout: 15_000 });
        await expectExternal(rosterBadge, url);
    });

    test('seeded offline → the badge disappears at the next interval refetch', async ({ page }) => {
        test.setTimeout(90_000);
        await seedTwitchLive(streamer.userId, true, handle);
        // Fake the page's timers before any app script runs, so the 120 s refetch interval can be fast-forwarded.
        await page.clock.install();
        await page.goto(`/users/${streamer.userId}`);
        const badge = liveBadge(page, streamer.username);
        await expect(badge).toBeVisible({ timeout: 15_000 });

        await seedTwitchLive(streamer.userId, false, handle);
        // Fire the refetchInterval (no remount, no sleep); the refetched live set no longer lists the streamer.
        await page.clock.runFor(LIVE_REFETCH_MS + 1_000);
        // Fast-forwarding fires every page timer due in that window; the badge must be gone on the profile itself, not because the page moved on.
        await expect(page, 'still on the streamer profile after the fast-forward').toHaveURL(new RegExp(`/users/${streamer.userId}$`));
        await expect(page.getByRole('link', { name: `${streamer.username} on Twitch (opens in a new tab)`, exact: true }), 'profile still rendered, Twitch icon no longer live').toBeVisible();
        await expect(badge, 'LIVE badge cleared by the interval refetch').toHaveCount(0);
    });

    test('a signed-out visitor to a profile is sent to sign-in, sees no icons or badge, and makes no /plugins/twitch request', async ({ page, browser }, testInfo) => {
        await seedTwitchLive(streamer.userId, true, handle);
        // Precondition (signed in): the surfaces exist, so the negatives below are not vacuous.
        await page.goto(`/users/${streamer.userId}`);
        await expect(liveBadge(page, streamer.username)).toBeVisible({ timeout: 15_000 });
        await expect(page.locator(`a[href="https://kick.com/${handle}"]`)).toBeVisible();

        const anon = await browser.newContext({ ...ANON, ...baseUrlOf(testInfo) });
        try {
            const anonPage = await anon.newPage();
            const twitchCalls: string[] = [];
            anonPage.on('request', (r) => {
                if (r.url().includes('/plugins/twitch/')) twitchCalls.push(r.url());
            });
            await anonPage.goto(`/users/${streamer.userId}`, { waitUntil: 'domcontentloaded' });
            // /users/:userId sits behind AuthGuard (app-routes.tsx:189, :223), which redirects to the sign-in page at `/`.
            await expect(anonPage, 'AuthGuard sends a signed-out visitor to the sign-in page')
                .toHaveURL((u) => u.pathname === '/', { timeout: 20_000 });
            await expect(anonPage.getByRole('button', { name: /sign in|continue with/i }).first()).toBeVisible({ timeout: 20_000 });
            await expect(anonPage.locator('h1, h2').first()).toBeVisible({ timeout: 15_000 });
            await expect(liveBadge(anonPage, streamer.username)).toHaveCount(0);
            await expect(anonPage.locator('a[href*="twitch.tv"], a[href*="youtube.com"], a[href*="kick.com"]')).toHaveCount(0);
            expect(twitchCalls, 'a signed-out profile makes no /plugins/twitch request').toEqual([]);
        } finally {
            await anon.close();
        }
    });
});
