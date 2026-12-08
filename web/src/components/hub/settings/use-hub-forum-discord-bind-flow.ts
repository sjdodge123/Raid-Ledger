/**
 * ROK-2432 — the unbound form's view of a bind: the POST plus the job it
 * started (or adopted from a 409, or found running on mount). While running
 * the form shows the step copy; a `done` job's read seeds the status with its
 * `result` and refreshes the reads a binding changes (in the job query itself,
 * so it also happens once the form is gone), so the card swaps to the bound
 * view without a reload; a `failed` job shows its error in plain words; a job
 * that vanishes mid-run (api restart → `idle`) says the bind was interrupted.
 */
import { useEffect, useRef, useState } from 'react';
import { bindRunningJobOf, type HubForumDiscordBindJob, type PutHubForumDiscordInput } from './hub-forum-discord-api';
import { bindProgressCopy } from './hub-forum-discord-bind-progress';
import { bindErrorMessage } from './hub-forum-discord-errors';
import { useBindHubForumDiscord, useHubForumDiscordBindJob } from './use-hub-forum-discord';

export const BIND_INTERRUPTED = 'The bind was interrupted. Try again.';

export interface BindFlow {
    running: boolean;
    /** The progress line while running, else null. */
    progress: string | null;
    /** The error line (never while running), else null. */
    alert: string | null;
    /** The POST's own error, for the name field. */
    postError: Error | null;
    start: (input: PutHubForumDiscordInput) => void;
    /** Hides the current error (the admin changed the form). */
    clear: () => void;
}

/** Runs `onInterrupted` when a job this form watched running reads back `idle`. */
function useInterrupted(job: HubForumDiscordBindJob | undefined, onInterrupted: () => void): void {
    const previous = useRef<HubForumDiscordBindJob['state'] | undefined>(undefined);
    useEffect(() => {
        const was = previous.current;
        previous.current = job?.state;
        if (was === 'running' && job?.state === 'idle') onInterrupted();
    }, [job, onInterrupted]);
}

function alertOf(postError: Error | null, job: HubForumDiscordBindJob | undefined, dismissed: string | null): string | null {
    if (postError && !bindRunningJobOf(postError)) return bindErrorMessage(postError);
    if (job?.state === 'failed' && job.error && job.finishedAt !== dismissed) return bindErrorMessage(job.error);
    return null;
}

/** The bind as the form shows it. */
export function useBindFlow(guildId: number): BindFlow {
    const bind = useBindHubForumDiscord(guildId);
    const job = useHubForumDiscordBindJob(guildId, true).data;
    const [dismissed, setDismissed] = useState<string | null>(null);
    const [interrupted, setInterrupted] = useState(false);
    useInterrupted(job, () => setInterrupted(true));
    const running = bind.isPending || job?.state === 'running';
    const clear = (): void => { bind.reset(); setInterrupted(false); setDismissed(job?.finishedAt ?? null); };
    return {
        running,
        progress: running ? bindProgressCopy(job) : null,
        alert: running ? null : (alertOf(bind.error, job, dismissed) ?? (interrupted ? BIND_INTERRUPTED : null)),
        postError: bind.error,
        start: (input) => { clear(); bind.mutate(input); },
        clear,
    };
}
