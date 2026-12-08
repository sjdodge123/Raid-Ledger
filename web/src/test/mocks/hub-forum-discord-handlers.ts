/**
 * ROK-2208 — default hub Forum ↔ Discord forum handlers: unlinked, no forum
 * channels, no bind job. Specs override with `server.use()`; the builders
 * shape payloads. ROK-2432: `bindJobHandlers` serves POST / GET `…/bind`.
 */
import { http, HttpResponse, type HttpHandler } from 'msw';
import type {
    HubForumDiscordBindError, HubForumDiscordBindJob, HubForumDiscordBindStep, HubForumDiscordBinding,
    HubForumDiscordChannelOption, HubForumDiscordPreflight, HubForumDiscordSharedOption,
} from '../../components/hub/settings/hub-forum-discord-api';

const GUILDS = 'http://localhost:3000/guilds';

export function forumDiscordBinding(overrides: Partial<HubForumDiscordBinding> = {}): HubForumDiscordBinding {
    return {
        channelId: '123456789012345678', channelName: 'event-planning', managed: true, shared: false, sharedWith: 0,
        tagName: null, boundAt: '2026-11-16T12:00:00.000Z', health: 'ok', missingPermissions: [], ...overrides,
    };
}

export function forumDiscordChannel(overrides: Partial<HubForumDiscordChannelOption> = {}): HubForumDiscordChannelOption {
    return { id: '223456789012345678', name: 'event-planning', sharedWith: 1, tagsFree: 18, ...overrides };
}

/** The shared `#event-planning` as preflight reports it: made, one hub, 18 tags free. */
export function forumDiscordShared(overrides: Partial<HubForumDiscordSharedOption> = {}): HubForumDiscordSharedOption {
    return {
        channelId: '223456789012345678', name: 'event-planning', sharedWith: 1, tagsUsed: 2, tagsFree: 18,
        tagName: 'saloon', missingPermissions: [], ...overrides,
    };
}

/** Preflight with the bot online, nothing missing and a free shared forum. */
export function forumDiscordPreflight(overrides: Partial<HubForumDiscordPreflight> = {}): HubForumDiscordPreflight {
    return { botOnline: true, missingToCreate: [], suggestedName: 'saloon', shared: forumDiscordShared(), ...overrides };
}

const STARTED = '2026-12-08T12:00:00.000Z';
const FINISHED = '2026-12-08T12:00:20.000Z';

/** A bind job; `idle` (everything null) by default. */
export function forumDiscordBindJob(overrides: Partial<HubForumDiscordBindJob> = {}): HubForumDiscordBindJob {
    return { state: 'idle', step: null, startedAt: null, finishedAt: null, error: null, result: null, ...overrides };
}

export const runningBindJob = (step: HubForumDiscordBindStep = 'queued'): HubForumDiscordBindJob =>
    forumDiscordBindJob({ state: 'running', step, startedAt: STARTED });

export const doneBindJob = (binding: HubForumDiscordBinding = forumDiscordBinding()): HubForumDiscordBindJob =>
    forumDiscordBindJob({ state: 'done', startedAt: STARTED, finishedAt: FINISHED, result: { binding } });

export const failedBindJob = (error: HubForumDiscordBindError): HubForumDiscordBindJob =>
    forumDiscordBindJob({ state: 'failed', startedAt: STARTED, finishedAt: FINISHED, error });

/** Nest's 409 body while this hub's bind runs (POST, PUT or DELETE). */
export function forumDiscordBindConflict(job: HubForumDiscordBindJob = runningBindJob('webhook')): Record<string, unknown> {
    return { statusCode: 409, code: 'FORUM_DISCORD_BIND_RUNNING', message: 'Sync is already being turned on for this hub.', job };
}

export interface BindCalls { posts: unknown[]; gets: number }

export interface BindJobOptions {
    /** What GET answers before any POST (a page opened mid-bind passes a running job). */
    initial?: HubForumDiscordBindJob[];
    /** What GET answers after a POST, in order; the last repeats. */
    after?: HubForumDiscordBindJob[];
    /** Overrides the POST's 202 running job (a refusal or a 409). */
    post?: () => Response;
}

function nextOf(list: HubForumDiscordBindJob[], index: number): HubForumDiscordBindJob {
    return list[Math.min(index, list.length - 1)] ?? forumDiscordBindJob();
}

/** POST / GET `…/bind` for one hub base URL, recording POST bodies and GET count. */
export function bindJobHandlers(base: string, options: BindJobOptions = {}): { calls: BindCalls; handlers: HttpHandler[] } {
    const calls: BindCalls = { posts: [], gets: 0 };
    const initial = options.initial ?? [forumDiscordBindJob()];
    const after = options.after ?? [doneBindJob()];
    let seen = 0;
    const handlers = [
        http.post(`${base}/forum-discord/bind`, async ({ request }) => {
            calls.posts.push(await request.json());
            seen = 0;
            return options.post ? options.post() : HttpResponse.json(runningBindJob(), { status: 202 });
        }),
        http.get(`${base}/forum-discord/bind`, () => {
            calls.gets += 1;
            seen += 1;
            return HttpResponse.json(nextOf(calls.posts.length > 0 ? after : initial, seen - 1));
        }),
    ];
    return { calls, handlers };
}

export const hubForumDiscordHandlers = [
    http.get(`${GUILDS}/:id/forum-discord/bind`, () => HttpResponse.json(forumDiscordBindJob())),
    http.get(`${GUILDS}/:id/forum-discord/preflight`, () => HttpResponse.json(forumDiscordPreflight())),
    http.get(`${GUILDS}/:id/forum-discord`, () => HttpResponse.json({ binding: null })),
    http.get(`${GUILDS}/:id/forum-discord/channels`, () => HttpResponse.json({ channels: [] })),
];
