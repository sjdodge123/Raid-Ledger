/**
 * MSW request handlers for common API routes used in component tests.
 *
 * These provide sensible defaults so tests don't need to mock the api-client
 * module directly. Individual tests can override with server.use() for
 * specific scenarios.
 */
import { http, HttpResponse } from 'msw';
import { createMockLineupDetail } from '../lineup-factories';
import { lfgHandlers } from './lfg-handlers';
import { discordThreadHandlers } from './discord-thread-handlers';
import { communityInsightsHandlers } from './community-insights-handlers';
import { calendarSyncHandlers } from './calendar-sync-handlers';
import { pelicanHandlers } from './pelican-handlers';
import { guildRaidsHandlers } from './guild-raids-handlers';
import { guildContentHandlers } from './guild-content-handlers';
import { hubPostsHandlers } from './hub-posts-handlers';
import { hubSessionNoteHandlers } from './hub-session-note-handlers';
import { guildIngameTextHandlers } from './guild-ingame-text-handlers';
import { guildRecruitmentHandlers } from './guild-recruitment-handlers';
import { guildProgressionHandlers } from './guild-progression-handlers';
import { guildContributionsHandlers } from './guild-contributions-handlers';
import { bg3Handlers } from './bg3-handlers';
import { guildDiscordHandlers } from './guild-discord-handlers';
import { hubDiscordHandlers } from './hub-discord-handlers';
import { hubNotificationMuteHandlers } from './hub-notification-mute-handlers';
import { absenceIgnoreHandler } from './game-time-calendar-handlers';
import { eventDiscussionHandlers } from './event-discussion-handlers';
import { eventPlanningForumHandlers } from './event-planning-forum-handlers';
import { streamLinksHandlers } from './stream-links-handlers';

const API_BASE = 'http://localhost:3000';

export const handlers = [
    // LFG reads (ROK-1453) — default empty; specs override per case.
    ...lfgHandlers,
    // Discord thread mirror (ROK-1483) — one message by default.
    ...discordThreadHandlers,
    // Admin Calendar Sync (ROK-1591) — off, no ids, no secrets.
    ...calendarSyncHandlers,
    // Pelican plugin admin (ROK-121) — nothing stored.
    ...pelicanHandlers,
    ...guildRaidsHandlers,
    // Guild page content (ROK-1786) — empty profile, no addons.
    ...guildContentHandlers,
    ...hubPostsHandlers, ...hubSessionNoteHandlers,
    // Guild message (ROK-2136) + Recruitment (ROK-1789) — nothing set, cards hidden; Progression (Part B) — empty.
    ...guildIngameTextHandlers, ...guildRecruitmentHandlers, ...guildProgressionHandlers,
    ...guildContributionsHandlers, ...bg3Handlers, ...guildDiscordHandlers,
    ...hubDiscordHandlers, ...eventDiscussionHandlers,
    // Admin event planning forum (ROK-2272) — no bound forums.
    ...eventPlanningForumHandlers,
    // Per-group notification mute (ROK-1832) — echo writes, no muted groups.
    ...hubNotificationMuteHandlers,
    ...streamLinksHandlers,
    // Auth — refresh (ROK-1353): mounting useAuth with no access token probes
    // POST /auth/refresh before settling on logged-out. Default to 401 (no
    // refresh cookie) so component tests resolve the probe deterministically.
    http.post(`${API_BASE}/auth/refresh`, () =>
        HttpResponse.text('Unauthorized', { status: 401 }),
    ),
    // Auth — profile
    http.get(`${API_BASE}/auth/profile`, () =>
        HttpResponse.json({
            id: 1,
            username: 'testuser',
            email: 'test@example.com',
            role: 'member',
            discordId: null,
            customAvatarUrl: null,
        }),
    ),

    // Events — list
    http.get(`${API_BASE}/events`, () =>
        HttpResponse.json({ data: [], meta: { total: 0, page: 1, limit: 25 } }),
    ),

    // Events — single
    http.get(`${API_BASE}/events/:id`, () =>
        HttpResponse.json({
            id: 1,
            title: 'Test Event',
            startTime: '2026-02-10T18:00:00.000Z',
            endTime: '2026-02-10T20:00:00.000Z',
            creatorId: 1,
        }),
    ),

    // Games — registry
    http.get(`${API_BASE}/games`, () => HttpResponse.json([])),

    // Users — preferences
    http.get(`${API_BASE}/users/me/preferences`, () =>
        HttpResponse.json({ theme: 'system', channelPrefs: {} }),
    ),

    // Users — characters
    http.get(`${API_BASE}/users/me/characters`, () =>
        HttpResponse.json({ data: [], meta: { total: 0 } }),
    ),

    // Notifications
    http.get(`${API_BASE}/notifications`, () =>
        HttpResponse.json({ data: [], meta: { total: 0, unreadCount: 0 } }),
    ),

    // Plugins
    http.get(`${API_BASE}/plugins`, () => HttpResponse.json([])),

    // Game time
    http.get(`${API_BASE}/users/me/game-time`, () =>
        HttpResponse.json({ slots: [], events: [], weekStart: null }),
    ),
    // ROK-1595: Ignore a synced absence → 204 (list fixtures are opt-in).
    absenceIgnoreHandler,

    // System — branding (public, ROK-877)
    http.get(`${API_BASE}/system/branding`, () =>
        HttpResponse.json({
            communityName: 'Test Community',
            communityLogoUrl: null,
        }),
    ),

    // Games — interest batch
    http.get(`${API_BASE}/games/interest/batch`, () => HttpResponse.json({})),

    // Admin settings
    http.get(`${API_BASE}/admin/settings/discord-bot`, () =>
        HttpResponse.json({ configured: false }),
    ),
    // ROK-1471: LFG board toggle + bot invite metadata
    http.get(`${API_BASE}/admin/settings/discord-bot/invite-url`, () =>
        HttpResponse.json({ url: null, permissions: [], clientId: null }),
    ),
    http.get(`${API_BASE}/admin/settings/discord-bot/lfg-board`, () =>
        HttpResponse.json({ enabled: false }),
    ),
    http.put(`${API_BASE}/admin/settings/discord-bot/lfg-board`, async ({ request }) => {
        const body = (await request.json()) as { enabled: boolean };
        return HttpResponse.json({ enabled: body.enabled });
    }),
    // ROK-1435: weekly digest settings (defaults: off, Monday 09:00, fallback channel)
    http.get(`${API_BASE}/admin/settings/discord-bot/weekly-digest`, () =>
        HttpResponse.json({ enabled: false, channelId: null, day: 1, hour: 9, timezone: 'UTC' }),
    ),
    http.put(`${API_BASE}/admin/settings/discord-bot/weekly-digest`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...body, timezone: 'UTC' });
    }),
    http.get(`${API_BASE}/admin/settings/oauth`, () =>
        HttpResponse.json({ configured: false }),
    ),
    // ROK-1703 D-5: the typed (or saved) ID + secret pair check
    http.post(`${API_BASE}/admin/settings/oauth/test`, () =>
        HttpResponse.json({ success: true, message: 'Credentials verified successfully!' }),
    ),
    http.get(`${API_BASE}/admin/settings/igdb`, () =>
        HttpResponse.json({ configured: false }),
    ),
    http.get(`${API_BASE}/admin/settings/igdb/adult-filter`, () =>
        HttpResponse.json({ enabled: false }),
    ),
    http.get(`${API_BASE}/admin/settings/igdb/sync-status`, () =>
        HttpResponse.json({ lastSync: null }),
    ),
    http.get(`${API_BASE}/admin/settings/blizzard`, () =>
        HttpResponse.json({ configured: false }),
    ),
    http.get(`${API_BASE}/admin/settings/demo/status`, () =>
        HttpResponse.json({ enabled: false }),
    ),
    http.get(`${API_BASE}/admin/settings/timezone`, () =>
        HttpResponse.json({ timezone: 'UTC' }),
    ),
    http.get(`${API_BASE}/admin/plugins`, () => HttpResponse.json([])),

    // Auth — user management
    http.get(`${API_BASE}/auth/users`, () =>
        HttpResponse.json({ data: [], meta: { total: 0 } }),
    ),

    // System status
    http.get(`${API_BASE}/system/status`, () =>
        HttpResponse.json({ status: 'ok', claimRequired: false }),
    ),

    // User profile — hearted games
    http.get(`${API_BASE}/users/:id/hearted-games`, () =>
        HttpResponse.json([]),
    ),

    // User profile — taste profile (ROK-949). Returns a neutral empty
    // profile so tests that incidentally render <TasteProfileSection>
    // don't hit an MSW miss. Tests asserting specific dimensions can
    // override with server.use().
    http.get(`${API_BASE}/users/:id/taste-profile`, ({ params }) => {
        const userId = Number(params.id);
        return HttpResponse.json({
            userId,
            dimensions: {
                co_op: 0,
                pvp: 0,
                battle_royale: 0,
                mmo: 0,
                moba: 0,
                fighting: 0,
                shooter: 0,
                racing: 0,
                sports: 0,
                rpg: 0,
                fantasy: 0,
                sci_fi: 0,
                adventure: 0,
                strategy: 0,
                survival: 0,
                crafting: 0,
                automation: 0,
                sandbox: 0,
                horror: 0,
                social: 0,
                roguelike: 0,
                puzzle: 0,
                platformer: 0,
                stealth: 0,
                fps: 0,
            },
            intensityMetrics: {
                intensity: 0,
                focus: 0,
                breadth: 0,
                consistency: 0,
            },
            archetype: {
                intensityTier: 'Casual',
                vectorTitles: [],
                descriptions: {
                    tier: 'Drops in once or twice a week',
                    titles: [],
                },
            },
            coPlayPartners: [],
            computedAt: '2026-04-17T00:00:00.000Z',
        });
    }),

    // User profile — similar players (ROK-949 companion endpoint).
    http.get(`${API_BASE}/users/:id/similar-players`, () =>
        HttpResponse.json({ similar: [] }),
    ),

    // Lineups — active list (ROK-1065: array of summaries, empty by default).
    http.get(`${API_BASE}/lineups/active`, () => HttpResponse.json([])),

    // Lineups — banner (ROK-1065: visibility surfaces in banner response).
    http.get(`${API_BASE}/lineups/banner`, () => HttpResponse.json(null)),
    // ROK-1374: no tie hold by default (the client maps 404 to null).
    http.get(
        `${API_BASE}/lineups/:id/tie-readiness`,
        () => new HttpResponse(null, { status: 404 }),
    ),

    // Lineups — common ground (ROK-934). Default empty payload so panels
    // mount without unhandled-request warnings; tests override per-case.
    http.get(`${API_BASE}/lineups/common-ground`, () =>
        HttpResponse.json({
            data: [],
            meta: {
                total: 0,
                appliedWeights: {
                    ownerWeight: 1,
                    saleBonus: 0,
                    fullPricePenalty: 0,
                    tasteWeight: 0,
                    socialWeight: 0,
                    intensityWeight: 0,
                },
                activeLineupId: 0,
                nominatedCount: 0,
                maxNominations: 20,
            },
        }),
    ),

    // Lineups — AI suggestions (ROK-931, ROK-1114). Default success payload
    // so CommonGroundPanel mounts cleanly; tests override to assert
    // loading/unavailable/error states.
    http.get(`${API_BASE}/lineups/:id/suggestions`, () =>
        HttpResponse.json({
            suggestions: [],
            generatedAt: '2026-04-25T00:00:00.000Z',
            voterCount: 0,
            voterScopeStrategy: 'community',
            cached: false,
        }),
    ),

    // Lineups — invitees add (ROK-1065). Returns refreshed detail.
    http.post(
        `${API_BASE}/lineups/:id/invitees`,
        async ({ request, params }) => {
            const lineupId = Number(params.id);
            const body = (await request.json()) as { userIds?: number[] };
            const userIds = Array.isArray(body?.userIds) ? body.userIds : [];
            return HttpResponse.json(
                createMockLineupDetail({
                    id: lineupId,
                    entries: [],
                    totalVoters: 0,
                    totalMembers: 0,
                    visibility: 'private',
                    invitees: userIds.map((id) => ({
                        id,
                        displayName: `User ${id}`,
                        steamLinked: false,
                    })),
                }),
            );
        },
    ),

    // Lineups — invitee remove (ROK-1065). API returns refreshed LineupDetailResponseDto.
    http.delete(`${API_BASE}/lineups/:id/invitees/:userId`, ({ params }) => {
        const lineupId = Number(params.id);
        return HttpResponse.json(
            createMockLineupDetail({
                id: lineupId,
                entries: [],
                totalVoters: 0,
                totalMembers: 0,
                visibility: 'private',
                invitees: [],
            }),
        );
    }),

    // Admin — dynamic discovery categories (ROK-567). Default: empty list.
    // Individual tests override with server.use() for pending/approved/rejected fixtures.
    http.get(`${API_BASE}/admin/discovery-categories`, () =>
        HttpResponse.json({ suggestions: [] }),
    ),
    http.patch(`${API_BASE}/admin/discovery-categories/:id`, () =>
        HttpResponse.json(buildDefaultSuggestion()),
    ),
    http.post(`${API_BASE}/admin/discovery-categories/:id/approve`, () =>
        HttpResponse.json(buildDefaultSuggestion({ status: 'approved' })),
    ),
    http.post(`${API_BASE}/admin/discovery-categories/:id/reject`, () =>
        HttpResponse.json(buildDefaultSuggestion({ status: 'rejected' })),
    ),
    http.post(`${API_BASE}/admin/discovery-categories/regenerate`, () =>
        HttpResponse.json({ ok: true }),
    ),

    // Community Insights (ROK-1099 + ROK-1310) — 7 reads + 1 refresh mutation.
    ...communityInsightsHandlers,
];

function buildDefaultSuggestion(
    overrides: Partial<{
        id: string;
        name: string;
        status: 'pending' | 'approved' | 'rejected' | 'expired';
    }> = {},
) {
    return {
        id: overrides.id ?? '00000000-0000-4000-8000-000000000000',
        name: overrides.name ?? 'Mock Category',
        description: 'Mock description',
        categoryType: 'trend',
        themeVector: [0, 0, 0, 0, 0, 0, 0],
        filterCriteria: {},
        candidateGameIds: [],
        status: overrides.status ?? 'pending',
        populationStrategy: 'vector',
        sortOrder: 0,
        expiresAt: null,
        generatedAt: '2026-04-22T00:00:00.000Z',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: '2026-04-22T00:00:00.000Z',
    };
}
