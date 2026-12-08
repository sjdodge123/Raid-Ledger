/**
 * ROK-2208 S3 — TanStack Query hooks for the hub's Discord forum binding.
 * Keys extend `guildPageKey(guildId)` and end with the viewer scope
 * (ROK-1314). Bind / unlink refresh the status, the channel list and the
 * preflight (share counts and free tag slots change with every binding);
 * unlink also drops the cached picker data so a remounted form never
 * preselects a forum the unlink just deleted. Both also refresh the admin
 * "Event planning forum" read (ROK-2272 S5b): its candidates are the bound forums.
 * ROK-2432: a bind is a job. The job query always refetches on mount (a cached
 * `idle` must never hide a bind another tab started) and polls every 2 s only
 * while `running` and the tab is visible; a 409 `FORUM_DISCORD_BIND_RUNNING`
 * on bind or unlink seeds it with the job it carries. The read that first sees
 * a job leave `running` seeds the status and refreshes the reads a binding
 * changes — wherever that read happens — and a bind this tab started keeps
 * being read after its form unmounts, so the admin "Event planning forum"
 * candidates refresh even when the sheet was closed mid-bind (Codex P2).
 */
import {
    focusManager, useMutation, useQuery, useQueryClient, type QueryClient, type UseMutationResult, type UseQueryResult,
} from '@tanstack/react-query';
import { useViewerCacheScope } from '../../../hooks/use-auth';
import { guildPageKey } from '../api/use-guild';
import { EVENT_PLANNING_FORUM_KEY } from '../../../hooks/admin/use-event-planning-forum';
import {
    bindRunningJobOf, deleteHubForumDiscord, fetchHubForumDiscord, fetchHubForumDiscordBind, fetchHubForumDiscordChannels,
    fetchHubForumDiscordPreflight, startHubForumDiscordBind, type HubForumDiscordBindJob, type HubForumDiscordChannelOptions,
    type HubForumDiscordPreflight, type HubForumDiscordStatus, type PutHubForumDiscordInput,
} from './hub-forum-discord-api';

/** How often a running bind job is re-read. */
export const BIND_POLL_MS = 2_000;

/** Prefix shared by the status and channel-list queries. */
export function hubForumDiscordKey(guildId: number): readonly unknown[] {
    return [...guildPageKey(guildId), 'forum-discord'] as const;
}

/** The bind job's query key for one viewer. */
export function hubForumDiscordBindKey(guildId: number, viewer: number | 'anon'): readonly unknown[] {
    return [...hubForumDiscordKey(guildId), 'bind', viewer] as const;
}

/** The status query's key for one viewer (a finished job seeds it with its `result`). */
export function hubForumDiscordStatusKey(guildId: number, viewer: number | 'anon'): readonly unknown[] {
    return [...hubForumDiscordKey(guildId), 'status', viewer] as const;
}

/** The hub's binding status (Officer+). */
export function useHubForumDiscord(guildId: number, enabled = true): UseQueryResult<HubForumDiscordStatus, Error> {
    const viewer = useViewerCacheScope();
    return useQuery({
        queryKey: hubForumDiscordStatusKey(guildId, viewer),
        queryFn: () => fetchHubForumDiscord(guildId),
        enabled: enabled && guildId > 0,
        retry: false,
    });
}

/** The forum channels the picker offers; only fetched while the form shows. */
export function useHubForumDiscordChannels(guildId: number, enabled: boolean): UseQueryResult<HubForumDiscordChannelOptions, Error> {
    const viewer = useViewerCacheScope();
    return useQuery({
        queryKey: [...hubForumDiscordKey(guildId), 'channels', viewer],
        queryFn: () => fetchHubForumDiscordChannels(guildId),
        enabled: enabled && guildId > 0,
        retry: false,
    });
}

/** Bot online, missing permissions and the shared forum; read before the picker. */
export function useHubForumDiscordPreflight(guildId: number, enabled: boolean): UseQueryResult<HubForumDiscordPreflight, Error> {
    const viewer = useViewerCacheScope();
    return useQuery({
        queryKey: [...hubForumDiscordKey(guildId), 'preflight', viewer],
        queryFn: () => fetchHubForumDiscordPreflight(guildId),
        enabled: enabled && guildId > 0,
        retry: false,
    });
}

/** Invalidates what a binding changes; `keepJob` spares the bind job (its own read is still in flight). */
function refreshReads(queryClient: QueryClient, guildId: number, keepJob = false): Promise<void> {
    const prefix = hubForumDiscordKey(guildId);
    return Promise.all([
        queryClient.invalidateQueries({ queryKey: prefix, predicate: (q) => !keepJob || q.queryKey[prefix.length] !== 'bind' }),
        queryClient.invalidateQueries({ queryKey: [...EVENT_PLANNING_FORUM_KEY] }),
    ]).then(() => undefined);
}

/** GETs the job; the read that sees it leave `running` (not as `failed`) seeds the status and refreshes. */
async function readBindJob(queryClient: QueryClient, guildId: number, viewer: number | 'anon'): Promise<HubForumDiscordBindJob> {
    const was = queryClient.getQueryData<HubForumDiscordBindJob>(hubForumDiscordBindKey(guildId, viewer))?.state;
    const job = await fetchHubForumDiscordBind(guildId);
    if (was === 'running' && job.state !== 'running' && job.state !== 'failed') {
        if (job.result) queryClient.setQueryData(hubForumDiscordStatusKey(guildId, viewer), job.result);
        void refreshReads(queryClient, guildId, true);
    }
    return job;
}

/** Re-reads a job this tab started until it leaves `running`, whether or not a form still observes it. */
async function followBindJob(queryClient: QueryClient, guildId: number, viewer: number | 'anon'): Promise<void> {
    const queryKey = hubForumDiscordBindKey(guildId, viewer);
    for (;;) {
        await new Promise((resolve) => setTimeout(resolve, BIND_POLL_MS));
        const query = queryClient.getQueryCache().find<HubForumDiscordBindJob>({ queryKey, exact: true });
        if (query?.state.data?.state !== 'running') return; // settled, or the cache was dropped
        if (query.getObserversCount() > 0) continue; // the mounted form polls it
        if (!focusManager.isFocused()) continue; // AC11: no reads while the tab is hidden
        const job = await queryClient.fetchQuery({ queryKey, queryFn: () => readBindJob(queryClient, guildId, viewer), staleTime: 0 }).catch(() => null);
        if (!job) return;
    }
}

/** The hub's bind job (Leader+): fresh on every mount, polled while running and visible. */
export function useHubForumDiscordBindJob(guildId: number, enabled: boolean): UseQueryResult<HubForumDiscordBindJob, Error> {
    const queryClient = useQueryClient();
    const viewer = useViewerCacheScope();
    return useQuery({
        queryKey: hubForumDiscordBindKey(guildId, viewer),
        queryFn: () => readBindJob(queryClient, guildId, viewer),
        enabled: enabled && guildId > 0,
        retry: false,
        staleTime: 0,
        refetchOnMount: 'always',
        refetchInterval: (query) => (query.state.data?.state === 'running' ? BIND_POLL_MS : false),
        refetchIntervalInBackground: false,
    });
}

/** Writes a job into the cache; `adopt(error)` takes the one a 409 `FORUM_DISCORD_BIND_RUNNING` carries. */
interface SeedBindJob { seed: (job: HubForumDiscordBindJob) => void; adopt: (error: unknown) => void; follow: () => void }

function useSeedBindJob(guildId: number): SeedBindJob {
    const queryClient = useQueryClient();
    const viewer = useViewerCacheScope();
    const seed = (job: HubForumDiscordBindJob): void => { queryClient.setQueryData(hubForumDiscordBindKey(guildId, viewer), job); };
    return {
        seed,
        adopt: (error) => { const job = bindRunningJobOf(error); if (job) seed(job); },
        follow: () => { void followBindJob(queryClient, guildId, viewer); },
    };
}

/** Refreshes everything an unlink changes. */
export function useRefresh(guildId: number, dropPicker = false): () => Promise<void> {
    const queryClient = useQueryClient();
    return () => {
        if (dropPicker) {
            for (const part of ['channels', 'preflight']) queryClient.removeQueries({ queryKey: [...hubForumDiscordKey(guildId), part] });
        }
        return refreshReads(queryClient, guildId);
    };
}

/** `POST …/bind` — start turning sync on; the 202 job (or a 409's running job) seeds the job query; the 202's is followed. */
export function useBindHubForumDiscord(guildId: number): UseMutationResult<HubForumDiscordBindJob, Error, PutHubForumDiscordInput> {
    const { seed, adopt, follow } = useSeedBindJob(guildId);
    return useMutation<HubForumDiscordBindJob, Error, PutHubForumDiscordInput>({
        mutationFn: (input) => startHubForumDiscordBind(guildId, input),
        onSuccess: (job) => { seed(job); follow(); },
        onError: adopt,
    });
}

/** `DELETE` — unlink; the variable asks to delete a bot-made, unshared forum. A 409 adopts the running job. */
export function useUnlinkHubForumDiscord(guildId: number): UseMutationResult<void, Error, boolean> {
    const onSuccess = useRefresh(guildId, true);
    const { adopt } = useSeedBindJob(guildId);
    return useMutation<void, Error, boolean>({
        mutationFn: (deleteForum) => deleteHubForumDiscord(guildId, deleteForum),
        onSuccess,
        onError: adopt,
    });
}
