/**
 * ROK-2432 — the bind form's progress line: plain-words copy for the step a
 * running bind job is on (spec §2.6). `queued` waits on another hub's bind
 * in the same Discord server; the webhook step is the one Discord can stall.
 */
import type { HubForumDiscordBindJob, HubForumDiscordBindStep } from './hub-forum-discord-api';

const STEP_COPY: Readonly<Record<HubForumDiscordBindStep, string>> = {
    queued: 'Waiting for another hub’s setup in this Discord server…',
    forum: 'Creating the forum…',
    tags: 'Setting up forum tags…',
    webhook: 'Setting up the webhook — Discord can take up to a minute…',
    saving: 'Saving…',
    posts: 'Tagging this hub’s existing posts…',
};

/** The copy for a running job's step; null for any other state. A running job without a step is queued. */
export function bindProgressCopy(job: HubForumDiscordBindJob | undefined): string | null {
    if (job?.state !== 'running') return null;
    return STEP_COPY[job.step ?? 'queued'];
}
