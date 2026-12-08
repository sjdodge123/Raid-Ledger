/**
 * ROK-2432 — the unbound form's view of a bind: the POST plus the job it
 * started (or adopted from a 409, or found running on mount). While running
 * the form shows the step copy; a `done` job seeds the status with its
 * `result` and refreshes the reads a binding changes, so the card swaps to the
 * bound view without a reload; a `failed` job shows its error in plain words;
 * a job that vanishes mid-run (api restart → `idle`) refreshes the status and,
 * if the hub is still unbound, says the bind was interrupted.
 */
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useViewerCacheScope } from '../../../hooks/use-auth';
import { bindRunningJobOf, type HubForumDiscordBindJob, type PutHubForumDiscordInput } from './hub-forum-discord-api';
import { bindProgressCopy } from './hub-forum-discord-bind-progress';
import { bindErrorMessage } from './hub-forum-discord-errors';
import { hubForumDiscordStatusKey, useBindHubForumDiscord, useHubForumDiscordBindJob, useRefresh } from './use-hub-forum-discord';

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

/** Runs `onSettle` once each time the job leaves `running`. */
function useSettle(guildId: number, job: HubForumDiscordBindJob | undefined, onInterrupted: () => void): void {
    const queryClient = useQueryClient();
    const viewer = useViewerCacheScope();
    const refresh = useRefresh(guildId);
    const previous = useRef<HubForumDiscordBindJob['state'] | undefined>(undefined);
    useEffect(() => {
        const was = previous.current;
        previous.current = job?.state;
        if (was !== 'running' || !job || job.state === 'running' || job.state === 'failed') return;
        if (job.result) queryClient.setQueryData(hubForumDiscordStatusKey(guildId, viewer), job.result);
        if (job.state === 'idle') onInterrupted();
        void refresh();
    }, [job, guildId, viewer, queryClient, refresh, onInterrupted]);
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
    useSettle(guildId, job, () => setInterrupted(true));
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
