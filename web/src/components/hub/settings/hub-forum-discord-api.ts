/**
 * ROK-2208 S3 — the hub Forum ↔ Discord forum binding
 * (`guilds/:id/forum-discord`). GET status / channels are Officer+; bind and
 * DELETE need `canManageDiscord`; preflight is Leader+. Responses parse against the strict
 * contract schemas (`hub-forum-discord.schema.ts`). ROK-2432: a bind is a job —
 * `POST …/bind` answers 202 with it running, `GET …/bind` reports its progress.
 */
import {
    HubForumDiscordBindConflictSchema,
    HubForumDiscordBindJobSchema,
    HubForumDiscordChannelOptionsSchema,
    HubForumDiscordPreflightSchema,
    HubForumDiscordStatusSchema,
    type HubForumDiscordBindJob,
    type HubForumDiscordChannelOptions,
    type HubForumDiscordPreflight,
    type HubForumDiscordStatus,
    type PutHubForumDiscordInput,
} from '@raid-ledger/contract';
import { fetchApi } from '../../../lib/api-client';
import { errorBodyOf } from '../../../lib/api/api-error';

export type {
    HubForumDiscordBindError, HubForumDiscordBindJob, HubForumDiscordBindStep, HubForumDiscordBinding, HubForumDiscordChannelOption, HubForumDiscordChannelOptions, HubForumDiscordHealth,
    HubForumDiscordMode, HubForumDiscordPreflight, HubForumDiscordSharedOption, HubForumDiscordStatus,
    HubForumDiscordTarget, PutHubForumDiscordInput,
} from '@raid-ledger/contract';

const base = (guildId: number): string => `/guilds/${guildId}/forum-discord`;

/** The hub's binding, or `{ binding: null }` while unlinked. */
export function fetchHubForumDiscord(guildId: number): Promise<HubForumDiscordStatus> {
    return fetchApi(base(guildId), {}, HubForumDiscordStatusSchema);
}

/** Forum channels the bot can see, with their share count and free tag slots. */
export function fetchHubForumDiscordChannels(guildId: number): Promise<HubForumDiscordChannelOptions> {
    return fetchApi(`${base(guildId)}/channels`, {}, HubForumDiscordChannelOptionsSchema);
}

/**
 * What the form needs before it can offer anything: bot online, the
 * permissions a create would lack, the own-forum name and the shared
 * `#event-planning` (with its free tag slots). Never 503s — read it first.
 */
export function fetchHubForumDiscordPreflight(guildId: number): Promise<HubForumDiscordPreflight> {
    return fetchApi(`${base(guildId)}/preflight`, {}, HubForumDiscordPreflightSchema);
}

/** Start a bind (create or join); the server answers 202 with the job running. */
export function startHubForumDiscordBind(guildId: number, input: PutHubForumDiscordInput): Promise<HubForumDiscordBindJob> {
    return fetchApi(`${base(guildId)}/bind`, { method: 'POST', body: JSON.stringify(input) }, HubForumDiscordBindJobSchema);
}

/** The hub's bind job: `idle`, `running` (with its step), `done` (with the status) or `failed`. */
export function fetchHubForumDiscordBind(guildId: number): Promise<HubForumDiscordBindJob> {
    return fetchApi(`${base(guildId)}/bind`, {}, HubForumDiscordBindJobSchema);
}

/** The running job a 409 `FORUM_DISCORD_BIND_RUNNING` (bind or unlink) carries, else null. */
export function bindRunningJobOf(error: unknown): HubForumDiscordBindJob | null {
    const parsed = HubForumDiscordBindConflictSchema.safeParse(errorBodyOf(error));
    return parsed.success ? parsed.data.job : null;
}

/** Unlink; `deleteForum` removes a bot-made, unshared forum on Discord too. */
export function deleteHubForumDiscord(guildId: number, deleteForum: boolean): Promise<void> {
    const query = deleteForum ? '?deleteForum=true' : '';
    return fetchApi<void>(`${base(guildId)}${query}`, { method: 'DELETE' });
}
