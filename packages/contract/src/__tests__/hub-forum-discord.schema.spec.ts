import { describe, expect, it } from 'vitest';
import {
    HubForumDiscordBindConflictSchema,
    HubForumDiscordBindJobSchema,
} from '../hub-forum-discord.schema.js';

const binding = {
    channelId: '123456789012345678',
    channelName: 'raid-night',
    managed: true,
    shared: false,
    sharedWith: 0,
    tagName: null,
    boundAt: '2026-12-08T10:00:00.000Z',
    health: 'ok',
    missingPermissions: [],
};

const running = {
    state: 'running',
    step: 'webhook',
    startedAt: '2026-12-08T10:00:00.000Z',
    finishedAt: null,
    error: null,
    result: null,
};

describe('HubForumDiscordBindJobSchema (ROK-2432)', () => {
    it('accepts a running job with its step', () => {
        expect(HubForumDiscordBindJobSchema.parse(running)).toEqual(running);
    });

    it('accepts a done job carrying the status body', () => {
        const done = { ...running, state: 'done', step: null, finishedAt: running.startedAt, result: { binding } };
        expect(HubForumDiscordBindJobSchema.parse(done)).toEqual(done);
    });

    it('accepts a failed job whose error lists the missing permissions', () => {
        const error = { code: 'FORUM_DISCORD_MISSING_PERMS', message: 'The bot is missing: Manage Webhooks.', missing: ['Manage Webhooks'] };
        const failed = { ...running, state: 'failed', step: null, error };
        expect(HubForumDiscordBindJobSchema.parse(failed)).toEqual(failed);
    });

    it('refuses an unknown step, an unknown state and an unknown field', () => {
        const bad = (j: object) => HubForumDiscordBindJobSchema.safeParse({ ...running, ...j }).success;
        expect(bad({ step: 'channel' })).toBe(false);
        expect(bad({ state: 'queued' })).toBe(false);
        expect(bad({ webhookId: '1' })).toBe(false);
    });

    it('refuses an error carrying an unknown field (never the webhook token)', () => {
        const error = { code: 'INTERNAL', message: 'x', token: 'secret' };
        expect(HubForumDiscordBindJobSchema.safeParse({ ...running, state: 'failed', error }).success).toBe(false);
    });
});

describe('HubForumDiscordBindConflictSchema (ROK-2432)', () => {
    it('accepts the 409 body Nest sends (statusCode included) and keeps the job', () => {
        const body = { statusCode: 409, code: 'FORUM_DISCORD_BIND_RUNNING', message: 'busy', job: running };
        expect(HubForumDiscordBindConflictSchema.parse(body).job).toEqual(running);
    });

    it('refuses another 409 code', () => {
        const body = { code: 'FORUM_DISCORD_ALREADY_BOUND', message: 'bound', job: running };
        expect(HubForumDiscordBindConflictSchema.safeParse(body).success).toBe(false);
    });
});
