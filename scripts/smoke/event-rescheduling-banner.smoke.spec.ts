/**
 * ROK-2465 — an event being rescheduled by poll leads to its poll.
 *
 *  1. A signed-in member who has not signed up sees "Join Event"; once the
 *     organizer opens a reschedule poll the event page shows the "being
 *     rescheduled" banner, the old time struck through, the paused line and no
 *     sign-up control, and the banner's button opens the poll.
 *  2. A hub event's reschedule poll is on its creator's Events banner, named
 *     after the event and carrying the hub's name.
 *
 * Every write is confirmed by polling the API before the page is trusted.
 * Needs DEMO_MODE (fixture user + community-hubs seed).
 */
import type { TestInfo } from '@playwright/test';
import { test, expect } from './base';
import { apiDelete, apiGet, apiPost, getAdminToken, getInviteeFixture } from './api-helpers';
import { signInAsAdmin, signInContextAs } from './browser-session';
import { seedCommunityHubs } from './hub-seed';
import { getFirstGameId } from './scheduling-poll-fixtures';

interface Poll { matchId: number; lineupId: number }

const JOIN_CONTROL = /join event|sign up|login to join/i;

function pollHref(poll: Poll): string {
    return `/community-lineup/${poll.lineupId}/schedule/${poll.matchId}`;
}

async function createEvent(admin: string, title: string, gameId: number, guildId?: number): Promise<number> {
    const start = new Date(Date.now() + 3 * 86_400_000);
    const end = new Date(start.getTime() + 2 * 3_600_000);
    const event = (await apiPost(admin, '/events', {
        title, gameId, startTime: start.toISOString(), endTime: end.toISOString(), maxAttendees: 10,
        ...(guildId !== undefined ? { guildId } : {}),
    })) as { id?: unknown } | null;
    if (typeof event?.id !== 'number') throw new Error(`[rescheduling] POST /events: ${JSON.stringify(event)}`);
    return event.id;
}

/** Open the event's reschedule poll and wait until the event page's own endpoint reports it. */
async function openReschedulePoll(admin: string, eventId: number, gameId: number): Promise<Poll> {
    const created = (await apiPost(admin, '/scheduling-polls', { gameId, linkedEventId: eventId })) as { id?: unknown; lineupId?: unknown } | null;
    if (typeof created?.id !== 'number' || typeof created.lineupId !== 'number') {
        throw new Error(`[rescheduling] POST /scheduling-polls: ${JSON.stringify(created)}`);
    }
    const poll = { matchId: created.id, lineupId: created.lineupId };
    await expect.poll(async () => {
        const detail = (await apiGet(admin, `/events/${eventId}/detail`)) as { event?: { reschedulingPoll?: Poll | null } } | null;
        return detail?.event?.reschedulingPoll?.matchId;
    }, { message: 'the event detail must carry its open reschedule poll', timeout: 15_000 }).toBe(poll.matchId);
    return poll;
}

/** Best-effort teardown: cancel whatever poll the event still points at, then delete the event. */
async function cleanUp(admin: string, eventId: number): Promise<void> {
    const event = (await apiGet(admin, `/events/${eventId}`).catch(() => null)) as { reschedulingPoll?: Poll | null } | null;
    const poll = event?.reschedulingPoll;
    if (poll) await apiPost(admin, `/lineups/${poll.lineupId}/schedule/${poll.matchId}/cancel`, {}).catch(() => undefined);
    await apiDelete(admin, `/events/${eventId}`).catch(() => undefined);
}

async function seedCrewHub(admin: string, gameId: number, testInfo: TestInfo): Promise<{ id: number; name: string }> {
    const body = (await seedCommunityHubs(admin, testInfo, 'resched', { gameId })) as {
        hubIds?: { crew?: unknown }; hubNames?: { crew?: unknown };
    } | null;
    const id = body?.hubIds?.crew;
    const name = body?.hubNames?.crew;
    if (typeof id !== 'number' || typeof name !== 'string') throw new Error(`[rescheduling] seed: ${JSON.stringify(body)}`);
    return { id, name };
}

test('event page: an open reschedule poll replaces sign-up with a banner that opens the poll', async ({ page, world }) => {
    const admin = await getAdminToken();
    const gameId = await getFirstGameId(admin);
    const eventId = await createEvent(admin, world.uid('resched'), gameId);
    try {
        await signInContextAs(page.context(), (await getInviteeFixture()).userId);
        await page.goto(`/events/${eventId}`);
        const roster = page.locator('#event-roster-section');
        await expect(roster.getByRole('button', { name: 'Join Event' }), 'control: sign-up is offered before the poll').toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId('rescheduling-banner')).toHaveCount(0);

        const poll = await openReschedulePoll(admin, eventId, gameId);
        await page.goto(`/events/${eventId}`);
        const banner = page.getByTestId('rescheduling-banner');
        await expect(banner).toBeVisible({ timeout: 20_000 });
        await expect(banner).toContainText('This event is being rescheduled');
        await expect(banner).toContainText(/the poll closes \w{3}, \w{3} \d{1,2}\./);
        await expect(page.locator('.event-banner__date s'), 'the old time is struck through').toBeVisible();
        await expect(page.locator('.event-banner__meta').getByTitle('Status: rescheduling')).toBeVisible();
        await expect(roster.getByTestId('signups-paused')).toHaveText('Sign-ups are paused until a new time is picked.');
        await expect(page.getByRole('button', { name: JOIN_CONTROL }), 'no sign-up button').toHaveCount(0);
        await expect(page.getByRole('link', { name: JOIN_CONTROL }), 'no sign-up link').toHaveCount(0);

        await banner.getByRole('link', { name: 'Vote on a new time' }).click();
        await expect(page).toHaveURL(new RegExp(`${pollHref(poll)}(?:[?#].*)?$`), { timeout: 15_000 });
        await expect(page.getByTestId('scheduling-composite'), 'the poll page rendered').toBeVisible({ timeout: 20_000 });
    } finally {
        await cleanUp(admin, eventId);
    }
});

test('Events banner: a hub event’s reschedule poll is named after the event for its creator', async ({ page, world }, testInfo) => {
    const admin = await getAdminToken();
    const gameId = await getFirstGameId(admin);
    const hub = await seedCrewHub(admin, gameId, testInfo);
    const title = world.uid('resched-hub');
    const eventId = await createEvent(admin, title, gameId, hub.id);
    try {
        const poll = await openReschedulePoll(admin, eventId, gameId);
        await signInAsAdmin(page.context());
        await page.goto('/events');
        const pill = page.getByTestId('standalone-poll-banner').locator(`a[href="${pollHref(poll)}"]`);
        await expect(pill, "the creator's Events banner lists the hub poll").toBeVisible({ timeout: 20_000 });
        await expect(pill).toContainText(`Reschedule: ${title}`);
        await expect(pill.getByTitle(`Hub: ${hub.name}`)).toBeVisible();
        const box = await pill.boundingBox();
        const width = await page.evaluate(() => document.documentElement.clientWidth);
        expect(box ? box.x + box.width : Infinity, 'a long title truncates inside the viewport').toBeLessThanOrEqual(width);
    } finally {
        await cleanUp(admin, eventId);
    }
});
