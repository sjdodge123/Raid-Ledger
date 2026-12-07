/**
 * Batch pricing hook for the discover page (ROK-800, ROK-1047).
 *
 * Fetches ITAD pricing for all visible game IDs in batches of 100.
 * The backend (ROK-1047) returns cached prices immediately; uncached or
 * stale games come back as `null` while the backend enqueues a fetch.
 * When the response contains any nulls, this hook polls every 60s so
 * the UI fills in as the cache backfills, without requiring a manual
 * refresh. ROK-2398: signed-in viewers only — the route answers 401 to an
 * anonymous caller, so a signed-out viewer fires nothing and gets an empty map
 * (no price badges). Polling stops after MAX_POLLS refetches (ROK-2384): a price
 * that is still missing after ~5 minutes appears on the next mount after
 * PENDING_STALE_MS (or a fresh 5-poll round if the query was garbage-collected),
 * or on reload, instead of polling forever.
 */
import { useMemo } from 'react';
import { useQueries, type Query } from '@tanstack/react-query';
import type { ItadGamePricingDto, ItadBatchPricingResponseDto } from '@raid-ledger/contract';
import { getGamePricingBatch } from '../lib/api-client';
import { useAuth } from './use-auth';

const BATCH_SIZE = 100;
/** Stable empty input for a signed-out viewer (ROK-2398). */
const NO_IDS: number[] = [];
const POLL_INTERVAL_MS = 60_000;
/** Refetches after the first fetch before polling gives up (ROK-2384). */
const MAX_POLLS = 5;
/** staleTime while any price is still null, so a remount after polling stopped refetches. */
const PENDING_STALE_MS = 5 * 60_000;
/** staleTime once every price is filled in. */
const PRICED_STALE_MS = 30 * 60_000;

/**
 * Fetch batch pricing for an array of game IDs.
 * Returns a Map of gameId to pricing data (or null).
 * Automatically chunks into groups of 100 to match the API limit.
 */
export function useGamesPricingBatch(
    gameIds: number[],
): Map<number, ItadGamePricingDto | null> {
    const { isAuthenticated } = useAuth();
    const sortedIds = useSortedUniqueIds(isAuthenticated ? gameIds : NO_IDS);
    const chunks = useMemo(() => chunkArray(sortedIds, BATCH_SIZE), [sortedIds]);

    const results = useQueries({
        queries: chunks.map((chunk) => ({
            queryKey: ['games', 'pricing', 'batch', chunk],
            queryFn: () => getGamePricingBatch(chunk),
            enabled: chunk.length > 0,
            // Pending prices go stale sooner, so a remount after the polls ran out refetches once (ROK-2384).
            staleTime: (query: Query<ItadBatchPricingResponseDto>) =>
                hasPendingPrices(query.state.data) ? PENDING_STALE_MS : PRICED_STALE_MS,
            refetchInterval: (query: Query<ItadBatchPricingResponseDto>) =>
                hasPendingPrices(query.state.data) && query.state.dataUpdateCount <= MAX_POLLS ? POLL_INTERVAL_MS : false,
        })),
    });

    return useMemo(() => {
        const map = new Map<number, ItadGamePricingDto | null>();
        for (const result of results) {
            if (!result.data?.data) continue;
            for (const [key, val] of Object.entries(result.data.data)) {
                map.set(Number(key), val);
            }
        }
        return map;
    }, [results]);
}

/** True if the response contains any null entries (fetch still pending). */
function hasPendingPrices(data: ItadBatchPricingResponseDto | undefined): boolean {
    if (!data?.data) return false;
    for (const value of Object.values(data.data)) {
        if (value === null) return true;
    }
    return false;
}

/** Deduplicate, filter, and sort IDs for stable query keys. */
function useSortedUniqueIds(gameIds: number[]): number[] {
    return useMemo(() => {
        const unique = [...new Set(gameIds.filter((id) => id > 0))];
        unique.sort((a, b) => a - b);
        return unique;
    }, [gameIds]);
}

/** Split an array into chunks of a given size. */
function chunkArray<T>(arr: T[], size: number): T[][] {
    if (arr.length === 0) return [];
    const chunks: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
    }
    return chunks;
}
