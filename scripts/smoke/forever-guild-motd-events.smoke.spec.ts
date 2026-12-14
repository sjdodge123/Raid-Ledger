/**
 * ROK-2458 — the WoW: Forever hub "Guild message" card can make the Message of
 * the Day follow this week's events ("Follow this week's events" in the Guild
 * message editor). Sibling of `forever-guild-text.smoke.spec.ts` (ROK-2136):
 * same fixture (`POST /admin/test/wow/seed-guild`, per-project/worker/run name,
 * officer = delegated editor, `member` = plain member) and the same
 * `#hub-widget-blizzard-forever-guild-text` card. Runs on every Playwright
 * project (desktop and mobile; the editor is a Modal at >=1024px, a
 * BottomSheet below).
 *
 * Events come from the normal product API: `POST /events` as the admin with
 * the guild's `guildId` (ROK-1787 tagging), and the admin's own
 * `POST /events/:id/signup { slotRole: 'tank' }` to fill a slot. Every event
 * starts in two days, inside the 7-day window; titles are short and
 * per-run, so the 40-character cut never touches them.
 *
 *  T1 Editor: an open guild event, a FULL guild event and an open event NOT
 *     tagged to the guild (operator ruling: hub-only events) → "Add guild
 *     text" → switch on → Opening line, Guild timezone and the locked preview
 *     show with "Not saved yet" → Save → the card shows the composed MOTD
 *     (only the open guild event, with the role the tank signup left open),
 *     "… from this week's events", and "In game is behind".
 *  T2 Member: the composed MOTD and its Updated line, no banner, no Edit.
 *  T3 Editor: an in-game report equal to the hub MOTD (seeded through
 *     `POST /admin/test/wow/seed-guild-game-text`) clears "In game is behind".
 *  T4 Editor: switch off → the MOTD field is editable again and keeps the
 *     composed text; after Save the banner is gone.
 *
 * Left to `guild-motd-events.integration.spec.ts`: the listener/debounce
 * recompose after a signup or a move (30 s debounce, too slow for a smoke),
 * 409/400 paths, and the 15-minute sweep. Every write is confirmed by polling
 * the API before the UI is asserted (`feedback_smoke_polling_for_async_writes`).
 * Seeded users and events are deleted in `finally`; the guild row stays.
 */
import type { Locator, Page, Response, TestInfo } from '@playwright/test';
import { test, expect } from './base';
import { apiDelete, apiGet, apiPost, apiPut, getAdminToken } from './api-helpers';
import { signInOnboardedMember } from './browser-session';

const GAME_SLUG = 'world-of-warcraft-forever';
const OPENER = 'Raids need you!';
const SMOKE_OPENER = 'Smoke raid night';
const OPENER_MAX = 60;
const OPEN_SPOTS = 'Open spots this week';
const FROM_EVENTS = 'from this week\'s events';
const BEHIND_HEADING = 'In game is behind';
const NEVER_REPORTED = 'The game has not reported its Message of the Day yet. Copy it and paste it in game.';
const NOT_SAVED = 'Not saved yet';
const MMO_OPEN = { type: 'mmo', tank: 1, healer: 1, dps: 1, flex: 0, bench: 0 };
const MMO_ONE_TANK = { type: 'mmo', tank: 1, healer: 0, dps: 0, flex: 0, bench: 0 };

type Role = 'gm' | 'officer' | 'member' | 'outsider';

interface SeededGuild { guildId: number; users: Record<Role, { userId: number }> }

interface IngameField { text: string; updatedAt: string; updatedBy: string | null; composed?: true }

interface MotdEvents { enabled: boolean; opener: string; preview: string; inGameBehind: boolean }

interface IngameText {
    motd: IngameField | null;
    info: IngameField | null;
    viewer: { canEdit: boolean };
    game?: { motd: { changedInGame: boolean } | null; info: unknown };
    /** ROK-2458 — editors only. */
    motdEvents?: MotdEvents;
}

let gameId: number | null = null;

function must<T>(value: T | undefined | null, label: string): T {
    if (value === undefined || value === null) throw new Error(`[forever-guild-motd-events] missing ${label}`);
    return value;
}

/** Unique per project, worker and run; short enough for the guild fixture (3-48) and the MOTD title cut (40). */
function runTag(testInfo: TestInfo): string {
    return `${testInfo.project.name.slice(0, 3)}${testInfo.workerIndex} ${Date.now().toString(36)}`;
}

async function seedGuild(token: string, testInfo: TestInfo): Promise<SeededGuild> {
    const body = (await apiPost(token, '/admin/test/wow/seed-guild', {
        name: `Gmotd ${runTag(testInfo)}`,
        gameSlug: GAME_SLUG,
    })) as Partial<SeededGuild> | null;
    if (typeof body?.guildId !== 'number' || !body.users) {
        throw new Error(`[forever-guild-motd-events] seed-guild: ${JSON.stringify(body)}`);
    }
    return { guildId: body.guildId, users: body.users };
}

/** Tracks what a test created so `finally` removes it even after a throw. */
interface Created { guild: SeededGuild | null; eventIds: number[] }

async function cleanUp(token: string, created: Created): Promise<void> {
    for (const id of created.eventIds) await apiDelete(token, `/events/${id}`).catch(() => undefined);
    for (const user of Object.values(created.guild?.users ?? {})) {
        await apiDelete(token, `/users/${user.userId}`).catch(() => undefined);
    }
}

/** An event two days out (inside the 7-day window); `guildId` null = not tagged to any hub. */
async function createEvent(token: string, created: Created, opts: { title: string; guildId: number | null; slotConfig: object }): Promise<number> {
    const start = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    start.setUTCMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    const event = (await apiPost(token, '/events', {
        title: opts.title,
        gameId: must(gameId, 'gameId'),
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        slotConfig: opts.slotConfig,
        ...(opts.guildId === null ? {} : { guildId: opts.guildId }),
    })) as { id?: number; guildId?: number | null } | null;
    if (typeof event?.id !== 'number') throw new Error(`[forever-guild-motd-events] POST /events: ${JSON.stringify(event)}`);
    created.eventIds.push(event.id);
    expect(event.guildId ?? null, `event "${opts.title}" tag`).toBe(opts.guildId);
    return event.id;
}

async function signUpAsTank(token: string, eventId: number): Promise<void> {
    await apiPost(token, `/events/${eventId}/signup`, { slotRole: 'tank' });
}

const textPath = (guildId: number): string => `/plugins/wow/guilds/${guildId}/ingame-text`;

async function textOf(jwt: string, guildId: number): Promise<IngameText> {
    return must((await apiGet(jwt, textPath(guildId))) as IngameText | null, `GET ${textPath(guildId)}`);
}

/** The guild's one open event (role slots 1/1/1), tagged to it. */
async function seedOpenEvent(admin: string, created: Created, guildId: number, testInfo: TestInfo): Promise<string> {
    const title = `Open ${runTag(testInfo)}`;
    await createEvent(admin, created, { title, guildId, slotConfig: MMO_OPEN });
    return title;
}

/** Turns the switch on through the API (as the T2–T4 precondition) and returns the composed MOTD. */
async function followEventsViaApi(admin: string, guildId: number, title: string): Promise<string> {
    await apiPut(admin, textPath(guildId), { motdEvents: { enabled: true, opener: OPENER, timezone: null } });
    await expect.poll(async () => (await textOf(admin, guildId)).motd?.text ?? '', {
        message: `the composed MOTD names the open guild event "${title}"`,
    }).toContain(title);
    const motd = must((await textOf(admin, guildId)).motd, 'composed motd');
    expect(motd.text.startsWith(`${OPENER} ${OPEN_SPOTS}`), `composed MOTD shape: ${motd.text}`).toBe(true);
    expect(motd.composed, 'the stored MOTD is flagged composed').toBe(true);
    return motd.text;
}

async function seedGameText(token: string, guildId: number, motd: string): Promise<void> {
    const body = (await apiPost(token, '/admin/test/wow/seed-guild-game-text', { guildId, motd })) as { guildId?: number } | null;
    if (body?.guildId !== guildId) throw new Error(`[forever-guild-motd-events] seed-guild-game-text: ${JSON.stringify(body)}`);
}

const card = (page: Page): Locator => page.locator('#hub-widget-blizzard-forever-guild-text');
const motdBlock = (page: Page): Locator => card(page).getByTestId('guild-text-motd');
const behind = (page: Page): Locator => card(page).getByTestId('guild-text-motd-behind');
const eventsSwitch = (page: Page): Locator => page.getByTestId('guild-text-motd-events-switch');

async function openOverview(page: Page, guildId: number): Promise<void> {
    const loaded = page.waitForResponse(
        (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(textPath(guildId)),
        { timeout: 20_000 },
    );
    await page.goto(`/hubs/${guildId}`);
    await expect(page.getByTestId('guild-overview')).toBeVisible({ timeout: 15_000 });
    expect((await loaded).status(), `GET ${textPath(guildId)}`).toBe(200);
}

function textWrite(page: Page, guildId: number): Promise<Response> {
    return page.waitForResponse(
        (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith(textPath(guildId)),
        { timeout: 20_000 },
    );
}

/** The card shows exactly the stored MOTD and the composed Updated line. */
async function expectComposedCard(page: Page, composed: string): Promise<void> {
    const text = motdBlock(page).getByTestId('guild-text-motd-text');
    await expect(text, 'the card shows the composed MOTD').toHaveText(composed, { timeout: 15_000 });
    expect(await text.textContent(), 'the card MOTD, exactly').toBe(composed);
    await expect(motdBlock(page).getByTestId('guild-text-motd-updated'), 'the composed Updated line')
        .toContainText(FROM_EVENTS);
}

async function saveDialog(page: Page, guildId: number): Promise<void> {
    const saved = textWrite(page, guildId);
    await page.getByTestId('guild-text-save').click();
    expect((await saved).status(), `PUT ${textPath(guildId)}`).toBe(200);
    await expect(eventsSwitch(page), 'a successful save closes the editor').toBeHidden({ timeout: 15_000 });
}

test.describe('WoW: Forever hub Message of the Day follows this week\'s events (ROK-2458)', () => {
    test.beforeAll(async () => {
        const token = await getAdminToken();
        const game = (await apiGet(token, `/games/slug/${GAME_SLUG}`)) as { id?: number } | null;
        gameId = typeof game?.id === 'number' ? game.id : null;
    });

    test.beforeEach(() => {
        test.skip(gameId === null, `"${GAME_SLUG}" is not in this env (boot seed seed-games.data.ts did not run)`);
    });

    test('T1 editor: switch on → opener, timezone, locked preview → Save → composed MOTD of open guild events only, In game is behind', async ({ page }, testInfo) => {
        const admin = await getAdminToken();
        const created: Created = { guild: null, eventIds: [] };
        try {
            const guild = await seedGuild(admin, testInfo);
            created.guild = guild;
            const gid = guild.guildId;
            const openTitle = `Open ${runTag(testInfo)}`;
            const fullTitle = `Full ${runTag(testInfo)}`;
            const otherTitle = `Hubless ${runTag(testInfo)}`;
            const openId = await createEvent(admin, created, { title: openTitle, guildId: gid, slotConfig: MMO_OPEN });
            const fullId = await createEvent(admin, created, { title: fullTitle, guildId: gid, slotConfig: MMO_ONE_TANK });
            await createEvent(admin, created, { title: otherTitle, guildId: null, slotConfig: MMO_OPEN });
            await signUpAsTank(admin, openId);
            await signUpAsTank(admin, fullId);

            const jwt = await signInOnboardedMember(page, guild.users.officer.userId);
            const before = await textOf(jwt, gid);
            expect({ motd: before.motd, canEdit: before.viewer.canEdit, enabled: before.motdEvents?.enabled },
                'a fresh guild: no MOTD, the officer edits, the switch is off').toEqual({ motd: null, canEdit: true, enabled: false });
            // The server preview reflects the fixture before any UI: only the open guild event, tank taken.
            await expect.poll(async () => (await textOf(jwt, gid)).motdEvents?.preview ?? '', {
                message: 'the preview lists the open guild event with the roles the tank signup left open',
            }).toContain(`${openTitle} (healer, dps)`);
            const preview = must((await textOf(jwt, gid)).motdEvents?.preview, 'motdEvents.preview');
            expect(preview, 'a full event is never listed').not.toContain(fullTitle);
            expect(preview, 'an event not tagged to this guild is never listed (hub-only ruling)').not.toContain(otherTitle);

            await openOverview(page, gid);
            const hint = card(page).getByTestId('guild-text-hint');
            await expect(hint, 'an editor sees the empty card\'s hint').toBeVisible({ timeout: 15_000 });
            await hint.getByTestId('guild-text-add').click();
            await expect(eventsSwitch(page), 'the editor shows the switch, off').toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
            await expect(page.getByTestId('guild-text-motd-opener'), 'no opener while off').toHaveCount(0);
            await expect(page.getByTestId('guild-text-motd-events-unsaved')).toHaveCount(0);

            await eventsSwitch(page).click();
            await expect(eventsSwitch(page)).toHaveAttribute('aria-checked', 'true');
            await expect(page.getByTestId('guild-text-motd-events-unsaved'), 'the unsaved switch says so').toHaveText(NOT_SAVED);
            const opener = page.getByTestId('guild-text-motd-opener');
            await expect(opener, 'Opening line shows').toHaveValue(OPENER);
            await expect(page.getByTestId('guild-text-timezone'), 'Guild timezone shows').toBeVisible();
            const previewBox = page.getByTestId('guild-text-motd-preview');
            await expect(previewBox, 'the locked preview shows the server preview').toHaveValue(preview);
            await expect(previewBox, 'the preview is read-only').toHaveAttribute('aria-readonly', 'true');
            await expect(page.getByTestId('guild-text-input-motd'), 'the editable MOTD field is replaced').toHaveCount(0);

            await opener.fill(SMOKE_OPENER);
            await expect(page.getByTestId('guild-text-motd-opener-count')).toHaveText(`${SMOKE_OPENER.length}/${OPENER_MAX}`);
            await expect(previewBox, 'the live preview leads with the new opener')
                .toHaveValue(`${SMOKE_OPENER}${preview.slice(OPENER.length)}`);

            await saveDialog(page, gid);
            await expect.poll(async () => {
                const t = await textOf(jwt, gid);
                return { enabled: t.motdEvents?.enabled, opener: t.motdEvents?.opener, composed: t.motd?.composed, behind: t.motdEvents?.inGameBehind };
            }, { message: 'Save stored the settings and composed the MOTD' })
                .toEqual({ enabled: true, opener: SMOKE_OPENER, composed: true, behind: true });
            const composed = must((await textOf(jwt, gid)).motd?.text, 'motd.text');
            expect(composed.startsWith(`${SMOKE_OPENER} ${OPEN_SPOTS}`), `composed: ${composed}`).toBe(true);
            expect(composed).toContain(`${openTitle} (healer, dps)`);
            expect(composed).not.toContain(fullTitle);
            expect(composed).not.toContain(otherTitle);

            await expectComposedCard(page, composed);
            await expect(behind(page), 'the editor sees In game is behind').toContainText(BEHIND_HEADING, { timeout: 15_000 });
            await expect(behind(page), 'the game never reported').toContainText(NEVER_REPORTED);
            await expect(page.getByTestId('guild-text-edit'), 'Edit replaces the empty hint').toBeVisible();
        } finally {
            await cleanUp(admin, created);
        }
    });

    test('T2 member: sees the composed MOTD and its Updated line, no banner, no Edit', async ({ page }, testInfo) => {
        const admin = await getAdminToken();
        const created: Created = { guild: null, eventIds: [] };
        try {
            const guild = await seedGuild(admin, testInfo);
            created.guild = guild;
            const title = await seedOpenEvent(admin, created, guild.guildId, testInfo);
            const composed = await followEventsViaApi(admin, guild.guildId, title);

            const jwt = await signInOnboardedMember(page, guild.users.member.userId);
            const view = await textOf(jwt, guild.guildId);
            expect({ text: view.motd?.text, canEdit: view.viewer.canEdit, events: view.motdEvents, game: view.game },
                'a member reads the composed MOTD and gets neither the settings nor the game block')
                .toEqual({ text: composed, canEdit: false, events: undefined, game: undefined });

            await openOverview(page, guild.guildId);
            await expectComposedCard(page, composed);
            await expect(behind(page), 'a member never sees In game is behind').toHaveCount(0);
            await expect(page.getByTestId('guild-text-edit'), 'a member has no Edit control').toHaveCount(0);
        } finally {
            await cleanUp(admin, created);
        }
    });

    test('T3 editor: a game report equal to the hub MOTD clears In game is behind', async ({ page }, testInfo) => {
        const admin = await getAdminToken();
        const created: Created = { guild: null, eventIds: [] };
        try {
            const guild = await seedGuild(admin, testInfo);
            created.guild = guild;
            const gid = guild.guildId;
            const title = await seedOpenEvent(admin, created, gid, testInfo);
            const composed = await followEventsViaApi(admin, gid, title);

            const jwt = await signInOnboardedMember(page, guild.users.officer.userId);
            expect((await textOf(jwt, gid)).motdEvents?.inGameBehind, 'behind before any report').toBe(true);
            await openOverview(page, gid);
            await expect(behind(page), 'the banner shows before the report').toContainText(BEHIND_HEADING, { timeout: 15_000 });

            await seedGameText(admin, gid, composed);
            await expect.poll(async () => {
                const t = await textOf(jwt, gid);
                return { behind: t.motdEvents?.inGameBehind, changed: t.game?.motd?.changedInGame, text: t.motd?.text };
            }, { message: 'a report equal to the hub MOTD is in sync' }).toEqual({ behind: false, changed: false, text: composed });

            await openOverview(page, gid);
            await expectComposedCard(page, composed);
            await expect(behind(page), 'In game is behind is gone').toHaveCount(0);
            await expect(card(page).getByTestId('guild-text-motd-game'), 'no Changed in game notice either').toHaveCount(0);
        } finally {
            await cleanUp(admin, created);
        }
    });

    test('T4 editor: switch off → the MOTD is editable again and keeps the composed text', async ({ page }, testInfo) => {
        const admin = await getAdminToken();
        const created: Created = { guild: null, eventIds: [] };
        try {
            const guild = await seedGuild(admin, testInfo);
            created.guild = guild;
            const gid = guild.guildId;
            const title = await seedOpenEvent(admin, created, gid, testInfo);
            const composed = await followEventsViaApi(admin, gid, title);

            const jwt = await signInOnboardedMember(page, guild.users.officer.userId);
            expect((await textOf(jwt, gid)).motdEvents?.enabled, 'the officer sees the switch on').toBe(true);
            await openOverview(page, gid);
            await expectComposedCard(page, composed);
            await page.getByTestId('guild-text-edit').click();
            await expect(eventsSwitch(page), 'the editor opens with the switch on').toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
            await expect(page.getByTestId('guild-text-motd-preview'), 'the locked preview shows').toHaveValue(composed);

            await eventsSwitch(page).click();
            await expect(eventsSwitch(page)).toHaveAttribute('aria-checked', 'false');
            await expect(page.getByTestId('guild-text-motd-events-unsaved')).toHaveText(NOT_SAVED);
            await expect(page.getByTestId('guild-text-motd-opener'), 'the opener hides with the switch off').toHaveCount(0);
            await expect(page.getByTestId('guild-text-motd-preview')).toHaveCount(0);
            const motdInput = page.getByTestId('guild-text-input-motd');
            await expect(motdInput, 'the editable MOTD field keeps the composed text').toHaveValue(composed);
            await expect(motdInput).toBeEditable();

            await saveDialog(page, gid);
            await expect.poll(async () => {
                const t = await textOf(jwt, gid);
                return { enabled: t.motdEvents?.enabled, text: t.motd?.text, behind: t.motdEvents?.inGameBehind };
            }, { message: 'switching off keeps the composed text as an ordinary MOTD' })
                .toEqual({ enabled: false, text: composed, behind: false });

            await expect(motdBlock(page).getByTestId('guild-text-motd-text')).toHaveText(composed, { timeout: 15_000 });
            await expect(behind(page), 'In game is behind exists only while the switch is on').toHaveCount(0);
            await page.getByTestId('guild-text-edit').click();
            await expect(eventsSwitch(page)).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
            await expect(page.getByTestId('guild-text-input-motd'), 'reopened, the MOTD is editable').toBeEditable();
            await expect(page.getByTestId('guild-text-input-motd')).toHaveValue(composed);
        } finally {
            await cleanUp(admin, created);
        }
    });
});
