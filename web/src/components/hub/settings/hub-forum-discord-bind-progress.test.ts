/**
 * ROK-2432 — the bind form's progress line: one plain-words line per job
 * step while running, nothing for any other state.
 */
import { describe, it, expect } from 'vitest';
import { doneBindJob, failedBindJob, forumDiscordBindJob, runningBindJob } from '../../../test/mocks/hub-forum-discord-handlers';
import { bindProgressCopy } from './hub-forum-discord-bind-progress';

describe('bindProgressCopy', () => {
    it.each([
        ['queued', 'Waiting for another hub’s setup in this Discord server…'],
        ['forum', 'Creating the forum…'],
        ['tags', 'Setting up forum tags…'],
        ['webhook', 'Setting up the webhook — Discord can take up to a minute…'],
        ['saving', 'Saving…'],
        ['posts', 'Tagging this hub’s existing posts…'],
    ] as const)('names the %s step', (step, copy) => {
        expect(bindProgressCopy(runningBindJob(step))).toBe(copy);
    });
    it('treats a running job without a step as queued', () => {
        expect(bindProgressCopy(forumDiscordBindJob({ state: 'running' }))).toBe('Waiting for another hub’s setup in this Discord server…');
    });
    it.each([
        ['no job', undefined],
        ['idle', forumDiscordBindJob()],
        ['done', doneBindJob()],
        ['failed', failedBindJob({ code: 'INTERNAL', message: 'x' })],
    ])('says nothing for %s', (_label, job) => {
        expect(bindProgressCopy(job)).toBeNull();
    });
});
