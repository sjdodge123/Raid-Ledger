/**
 * ROK-1893 P3 — `GET /hubs/:id/polls`: the open scheduling polls tagged to a
 * community hub, in the same shape as `GET /scheduling-polls/active`. The key
 * sits under `standalone-polls`, so creating a poll refreshes the list.
 */
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { ActiveStandalonePollDto } from '@raid-ledger/contract';
import { fetchApi } from '../../../lib/api/fetch-api';

/** Root of every open-polls list: the site-wide one (`active`) and each hub's. */
const openPollsRootKey = ['standalone-polls'] as const;

export const hubPollsKey = (hubId: number): readonly unknown[] => [...openPollsRootKey, 'hub', hubId];

/**
 * Refetch the site-wide and every hub's open-polls list. Called after a poll
 * stops being open (cancel, complete, lock-in), or the event it is named after
 * goes away, so a stale row does not linger for the five-minute default
 * freshness window.
 */
export function invalidateOpenPolls(qc: QueryClient): void {
    void qc.invalidateQueries({ queryKey: openPollsRootKey });
}

export function getHubPolls(hubId: number): Promise<ActiveStandalonePollDto[]> {
    return fetchApi(`/hubs/${hubId}/polls`);
}

export function useHubPolls(hubId: number): UseQueryResult<ActiveStandalonePollDto[], Error> {
    return useQuery({ queryKey: hubPollsKey(hubId), queryFn: () => getHubPolls(hubId) });
}
