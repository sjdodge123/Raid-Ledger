/**
 * ROK-2272 S5b — a hub forum bind or unlink changes the admin "Event planning
 * forum" candidates, so both mark that cached read stale (the card would
 * otherwise show the old picker / read-only line for five minutes).
 * ROK-2432 — the bind is a job: a finished job seeds the status and runs that
 * refresh; the job query refetches on every mount whatever its cache age (i)
 * and polls while `running`; a 409 `FORUM_DISCORD_BIND_RUNNING` on bind (ii)
 * or unlink (iii) seeds the job it carries. Codex P2: a bind whose form
 * unmounts mid-run still refreshes the event planning candidates when it ends.
 */
import type { ReactNode } from 'react';
import { describe, it, expect } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '../../../test/mocks/server';
import {
    bindJobHandlers, doneBindJob, forumDiscordBindConflict, forumDiscordBindJob, forumDiscordBinding, runningBindJob, type BindJobOptions,
} from '../../../test/mocks/hub-forum-discord-handlers';
import { EVENT_PLANNING_FORUM_URL, planningForumCandidate, planningForumSettings } from '../../../test/mocks/event-planning-forum-handlers';
import { EVENT_PLANNING_FORUM_KEY, useEventPlanningForum } from '../../../hooks/admin/use-event-planning-forum';
import {
    BIND_POLL_MS, hubForumDiscordBindKey, hubForumDiscordStatusKey, useBindHubForumDiscord, useHubForumDiscordBindJob, useUnlinkHubForumDiscord,
} from './use-hub-forum-discord';
import { useBindFlow } from './use-hub-forum-discord-bind-flow';

const BASE = 'http://localhost:3000/guilds/9';
const JOB_KEY = hubForumDiscordBindKey(9, 'anon');
const POLL_WAIT = { timeout: 4_000 };

interface Setup { client: QueryClient; gets: () => number; wrapper: (p: { children: ReactNode }) => ReactNode }

function setup(bind: BindJobOptions = {}, unlink: () => Response = () => new HttpResponse(null, { status: 204 })): Setup {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false } } });
    client.setQueryData([...EVENT_PLANNING_FORUM_KEY], planningForumSettings());
    const jobs = bindJobHandlers(BASE, bind);
    server.use(...jobs.handlers, http.delete(`${BASE}/forum-discord`, unlink));
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    return { client, gets: () => jobs.calls.gets, wrapper };
}

const planningStale = (client: QueryClient): boolean | undefined =>
    client.getQueryState([...EVENT_PLANNING_FORUM_KEY])?.isInvalidated;

describe('hub forum bind/unlink refresh the event planning forum read', () => {
    it('a bind job that finishes seeds the status and marks the event planning forum stale', async () => {
        const { client, wrapper } = setup({ after: [doneBindJob()] });
        const { result } = renderHook(() => useBindFlow(9), { wrapper });
        await waitFor(() => expect(client.getQueryData(JOB_KEY)).toEqual(forumDiscordBindJob()));
        expect(planningStale(client)).toBe(false);
        act(() => result.current.start({ mode: 'existing', channelId: '423456789012345678', ack: true }));
        await waitFor(() => expect(result.current.running).toBe(true));
        await waitFor(() => expect(planningStale(client)).toBe(true), POLL_WAIT);
        expect(client.getQueryData(hubForumDiscordStatusKey(9, 'anon'))).toEqual({ binding: forumDiscordBinding() });
    });

    it('a bind whose form unmounts mid-run still refreshes the event planning candidates when it ends', async () => {
        const { client, wrapper } = setup({ after: [doneBindJob()] });
        let planningGets = 0;
        server.use(http.get(EVENT_PLANNING_FORUM_URL, () => {
            planningGets += 1;
            return HttpResponse.json(planningForumSettings({ candidates: planningGets > 1 ? [planningForumCandidate()] : [] }));
        }));
        const form = renderHook(() => useBindFlow(9), { wrapper });
        await waitFor(() => expect(client.getQueryData(JOB_KEY)).toEqual(forumDiscordBindJob()));
        act(() => form.result.current.start({ mode: 'existing', channelId: '423456789012345678', ack: true }));
        await waitFor(() => expect(client.getQueryData(JOB_KEY)).toEqual(runningBindJob()));
        form.unmount();
        const planning = renderHook(() => useEventPlanningForum(), { wrapper });
        await waitFor(() => expect(planning.result.current.data?.candidates).toEqual([]));
        await waitFor(() => expect(planning.result.current.data?.candidates).toEqual([planningForumCandidate()]), POLL_WAIT);
        expect(client.getQueryData(hubForumDiscordStatusKey(9, 'anon'))).toEqual({ binding: forumDiscordBinding() });
    });

    it('a bind followed after its form unmounts reads nothing while the tab is hidden (AC11)', async () => {
        const { client, gets, wrapper } = setup({ after: [doneBindJob()] });
        const form = renderHook(() => useBindFlow(9), { wrapper });
        await waitFor(() => expect(client.getQueryData(JOB_KEY)).toEqual(forumDiscordBindJob()));
        act(() => form.result.current.start({ mode: 'existing', channelId: '423456789012345678', ack: true }));
        await waitFor(() => expect(client.getQueryData(JOB_KEY)).toEqual(runningBindJob()));
        focusManager.setFocused(false);
        try {
            form.unmount();
            const before = gets();
            // Proving an absence needs a window: two follower periods with the tab hidden.
            await new Promise((resolve) => setTimeout(resolve, BIND_POLL_MS * 2 + 300));
            expect(gets(), 'no bind-job GET while hidden').toBe(before);
            expect(client.getQueryData(JOB_KEY)).toEqual(runningBindJob());
        } finally {
            focusManager.setFocused(undefined);
        }
        await waitFor(() => expect(client.getQueryData(JOB_KEY)).toEqual(doneBindJob()), POLL_WAIT);
    }, 15_000);

    it('unlink marks the event planning forum query stale', async () => {
        const { client, wrapper } = setup();
        const { result } = renderHook(() => useUnlinkHubForumDiscord(9), { wrapper });
        await act(() => result.current.mutateAsync(false));
        expect(planningStale(client)).toBe(true);
    });
});

describe('the bind job query (ROK-2432)', () => {
    it.each([
        ['10 s', 10_000],
        ['6 min', 6 * 60_000],
    ])('(i) a cached idle job %s old is refetched on mount and polled while running', async (_age, age) => {
        const { client, gets, wrapper } = setup({ initial: [runningBindJob('forum'), runningBindJob('tags')] });
        client.setQueryData(JOB_KEY, forumDiscordBindJob(), { updatedAt: Date.now() - age });
        const { result } = renderHook(() => useHubForumDiscordBindJob(9, true), { wrapper });
        await waitFor(() => expect(result.current.data).toEqual(runningBindJob('forum')));
        await waitFor(() => expect(result.current.data).toEqual(runningBindJob('tags')), POLL_WAIT);
        expect(gets()).toBeGreaterThanOrEqual(2);
    });

    it('(ii) a POST answered 409 FORUM_DISCORD_BIND_RUNNING seeds the carried job and polls it', async () => {
        const conflict = forumDiscordBindConflict(runningBindJob('webhook'));
        const { client, gets, wrapper } = setup({ post: () => HttpResponse.json(conflict, { status: 409 }), after: [runningBindJob('saving')] });
        const { result } = renderHook(() => ({ bind: useBindHubForumDiscord(9), job: useHubForumDiscordBindJob(9, true) }), { wrapper });
        await waitFor(() => expect(result.current.job.data).toEqual(forumDiscordBindJob()));
        await act(() => result.current.bind.mutateAsync({ mode: 'create', target: 'shared', ack: true }).catch(() => undefined));
        expect(client.getQueryData(JOB_KEY)).toEqual(runningBindJob('webhook'));
        const before = gets();
        await waitFor(() => expect(result.current.job.data).toEqual(runningBindJob('saving')), POLL_WAIT);
        expect(gets()).toBeGreaterThan(before);
    });

    it('(iii) an unlink answered 409 FORUM_DISCORD_BIND_RUNNING seeds the carried job', async () => {
        const conflict = forumDiscordBindConflict(runningBindJob('posts'));
        const { client, wrapper } = setup({}, () => HttpResponse.json(conflict, { status: 409 }));
        const { result } = renderHook(() => useUnlinkHubForumDiscord(9), { wrapper });
        await act(() => result.current.mutateAsync(false).catch(() => undefined));
        expect(client.getQueryData(JOB_KEY)).toEqual(runningBindJob('posts'));
        expect(planningStale(client)).toBe(false);
    });
});
