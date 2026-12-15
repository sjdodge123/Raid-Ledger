/**
 * ROK-2136 — MSW fixtures for the WoW: Forever "Guild message" card. The
 * default handler answers a member with nothing set (the card stays hidden),
 * so hub Overview specs that never look at it are unaffected. Specs
 * `server.use()` `guildIngameTextGetHandler` with their own state.
 */
import { http, HttpResponse } from 'msw';
import type {
    GuildIngameGameReport, GuildIngameText, GuildIngameTextField, GuildMotdEvents, IngameTextFieldKey,
} from '@raid-ledger/contract';

export const GUILD_INGAME_TEXT_URL = 'http://localhost:3000/plugins/wow/guilds/:id/ingame-text';

/** Microseconds kept on purpose: the server compares `updatedAt` as an exact string. */
export const MOTD_UPDATED_AT = '2026-11-08T10:00:00.123456Z';
export const INFO_UPDATED_AT = '2026-11-08T09:00:00.654321Z';

export function buildIngameField(over: Partial<GuildIngameTextField> = {}): GuildIngameTextField {
    return { text: 'Raid tonight 8pm\nBring flasks', updatedAt: MOTD_UPDATED_AT, updatedBy: 'Mira', ...over };
}

export function buildGuildIngameText(
    motd: GuildIngameTextField | null,
    info: GuildIngameTextField | null,
    canEdit = false,
): GuildIngameText {
    return { guildId: 5, motd, info, viewer: { canEdit } };
}

/** ROK-2458 — the editor's "Follow this week's events" settings block; off, default opener, community zone by default. */
export function buildMotdEvents(over: Partial<GuildMotdEvents> = {}): GuildMotdEvents {
    return {
        enabled: false, opener: 'Raids need you!', timezone: null, effectiveTimezone: 'America/New_York', timezoneAbbr: 'EST', defaultTimezoneAbbr: 'EST',
        preview: 'Raids need you! Open spots this week (times EST): Tue 8pm Molten Core (tank). Sign up: raid.gamernight.net',
        inGameBehind: false, ...over,
    };
}

/** ROK-2137 — one field's in-game report (editors only); `changedInGame` true by default. */
export function buildGameReport(over: Partial<GuildIngameGameReport> = {}): GuildIngameGameReport {
    return { gameText: 'Raid moved to 9pm', gameReportedAt: '2026-11-08T11:00:00.000000Z', changedInGame: true, ...over };
}

/** ROK-2137 — `POST …/ingame-text/:field/adopt|push` → `body` (200), or `status` with an error body. */
export function guildIngameGameActionHandler(
    field: IngameTextFieldKey,
    action: 'adopt' | 'push',
    reply: GuildIngameText | { status: number },
    gate?: Promise<void>,
    onBody?: (body: unknown) => void,
) {
    return http.post(`${GUILD_INGAME_TEXT_URL}/${field}/${action}`, async ({ request }) => {
        onBody?.(await request.json());
        if (gate) await gate;
        return 'status' in reply
            ? HttpResponse.json({ statusCode: reply.status, message: 'No in-game report for this field yet', code: 'NO_GAME_REPORT' }, { status: reply.status })
            : HttpResponse.json(reply);
    });
}

/** GET → `body` (200), or the 403 a non-member gets. */
export function guildIngameTextGetHandler(body: GuildIngameText | 'forbidden') {
    return http.get(GUILD_INGAME_TEXT_URL, () => (body === 'forbidden'
        ? HttpResponse.json({ statusCode: 403, message: 'Forbidden' }, { status: 403 })
        : HttpResponse.json(body)));
}

export const guildIngameTextHandlers = [guildIngameTextGetHandler(buildGuildIngameText(null, null))];
