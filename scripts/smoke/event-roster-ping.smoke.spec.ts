/**
 * Event roster ping smoke (ROK-2390) — desktop AND mobile.
 *
 * Seeds the ROK-2226 event-discussion fixture (an open hub event; crew
 * member-1 "member" and a tag-keyed non-member "PUG" are both signed up).
 *   1. The member types `@event` in the event-page discussion panel → the
 *      `Pinged 1 player` toast; posting `@event` again → the cooldown toast.
 *   2. The PUG's bell lists "… pinged the roster"; clicking it opens the
 *      event with the discussion panel open (`?discussion=1`).
 *
 * Every write is confirmed by polling the API before the UI is trusted
 * (memory `feedback_smoke_polling_for_async_writes`).
 */
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './base';
import { apiGet, apiPost, getAdminToken, pollForCondition } from './api-helpers';
import { hubSeedTag, seedCommunityHubs } from './hub-seed';
import { signInOnboardedMember } from './browser-session';
import { editorTextbox } from './hub-post-editor';

const SLUG = 'event-roster-ping';

interface PingSeed { eventId: number; memberUserId: number; pugUserId: number }
interface NotificationRow { type: string; title?: string; payload?: Record<string, unknown> }

/** Fail loudly on a missing element (strict flags: no `!`). */
function must<T>(value: T | undefined | null, label: string): T {
    if (value === undefined || value === null) throw new Error(`[${SLUG}] missing ${label}`);
    return value;
}

function isSeed(v: unknown): v is { eventId: number; pugUserId: number } {
    const s = v as { eventId?: unknown; pugUserId?: unknown } | null;
    return typeof s?.eventId === 'number' && typeof s.pugUserId === 'number';
}

async function seedPing(testInfo: TestInfo): Promise<PingSeed> {
    const admin = await getAdminToken();
    const hubs = (await seedCommunityHubs(admin, testInfo, 'ev-roster-ping', { dedicatedGame: true })) as
        { hubIds?: { crew?: number }; memberUserIds?: number[] } | null;
    const crew = must(hubs?.hubIds?.crew, `crew hub in ${JSON.stringify(hubs)}`);
    const memberUserId = must(hubs?.memberUserIds?.[1], 'crew member-1');
    const readerUserId = must(hubs?.memberUserIds?.[2], 'crew member-2');
    const seed: unknown = await apiPost(admin, `/admin/test/hubs/${crew}/event-discussion/seed`, {
        memberUserId, readerUserId, tag: hubSeedTag(SLUG, testInfo),
    });
    if (!isSeed(seed)) throw new Error(`[${SLUG}] seed: ${JSON.stringify(seed)}`);
    return { eventId: seed.eventId, memberUserId, pugUserId: seed.pugUserId };
}

/** Type `text` into the panel's reply editor and submit. */
async function submitReply(page: Page, text: string): Promise<void> {
    const box = await editorTextbox(page, page.getByTestId('forum-reply-input'));
    await box.click();
    await page.keyboard.type(text);
    await expect(box, 'the reply editor holds the typed text').toContainText(text);
    await page.getByTestId('forum-reply-submit').click();
}

test.describe('event roster ping', () => {
    test('@event toasts the outcome, then the cooldown; the other signup gets a bell that opens the discussion', async ({ page, browser, baseURL }, testInfo) => {
        const seed = await seedPing(testInfo);
        await signInOnboardedMember(page, seed.memberUserId);
        await page.goto(`/events/${seed.eventId}?discussion=1`);
        const panel = page.getByTestId('event-discussion-panel');
        await expect(panel.getByTestId('forum-reply-composer'), 'a signed-up viewer gets the composer').toBeVisible({ timeout: 20_000 });
        await expect(panel.getByTestId('event-roster-ping-hint'), 'the composer carries the @event hint')
            .toHaveText('Type @event to ping everyone signed up.');

        await submitReply(page, '@event see you at the start');
        await expect(page.getByText('Pinged 1 player'), 'the first @event toasts the sent count').toBeVisible({ timeout: 15_000 });
        await submitReply(page, '@event again please');
        await expect(page.getByText(/The roster was pinged recently\. Try again in \d+ min\./), 'the second @event toasts the cooldown').toBeVisible({ timeout: 15_000 });

        const pugContext = await browser.newContext(baseURL === undefined ? {} : { baseURL });
        try {
            const pugPage = await pugContext.newPage();
            const pugJwt = await signInOnboardedMember(pugPage, seed.pugUserId);
            await pollForCondition(async () => {
                const rows = ((await apiGet(pugJwt, '/notifications?limit=50')) ?? []) as NotificationRow[];
                return rows.find((n) => n.type === 'event_roster_ping') ?? null;
            }, { timeoutMs: 30_000, description: 'event_roster_ping reaches the other signed-up member' });

            await pugPage.goto('/players');
            const bell = pugPage.getByRole('button', { name: 'Notifications' }).first();
            await expect(bell, 'the header bell renders').toBeVisible({ timeout: 15_000 });
            await bell.click();
            const item = pugPage.getByRole('button').filter({ hasText: /pinged the roster/ }).first();
            await expect(item, 'the bell lists the roster ping').toBeVisible({ timeout: 15_000 });
            await item.click();
            await expect(pugPage, 'the bell row opens the event with the discussion panel').toHaveURL(new RegExp(`/events/${seed.eventId}\\?discussion=1`), { timeout: 15_000 });
            await expect(pugPage.getByTestId('event-discussion-panel'), 'the discussion panel is open').toBeVisible({ timeout: 20_000 });
        } finally {
            await pugContext.close();
        }
    });
});
