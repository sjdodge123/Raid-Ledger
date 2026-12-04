/**
 * ROK-2215 W4 — a plan link's dungeon id resolves against the game's DUNGEON
 * list only, byte-identical to what a manual tick in the content browser makes.
 */
import { describe, it, expect } from 'vitest';
import type { ReactNode } from 'react';
import { createElement } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { WowInstanceDto } from '@raid-ledger/contract';
import { server } from '../../../test/mocks/server';
import { createTestQueryClient } from '../../../test/render-helpers';
import { WOW_FOREVER_GAME_SLUG } from '../lib/forever-identity';
import { buildBasicInstanceDetail } from '../lib/instance-detail';
import { useInstancePrefill } from './use-instance-prefill';

const INSTANCES_URL = 'http://localhost:3000/blizzard/instances';
const DUNGEON: WowInstanceDto = { id: 90000004, name: 'Wailing Caverns', shortName: 'WC', expansion: 'Classic', minimumLevel: 15, maximumLevel: 25 };
const RAID: WowInstanceDto = { id: 90000100, name: 'Molten Core', expansion: 'Classic', minimumLevel: 60, maximumLevel: 60 };

/** Serves DUNGEON for `type=dungeon` and RAID for `type=raid`. */
function serveLists(): void {
    server.use(http.get(INSTANCES_URL, ({ request }) => {
        const type = new URL(request.url).searchParams.get('type');
        return HttpResponse.json({ data: type === 'raid' ? [RAID] : [DUNGEON] });
    }));
}

function run(slug: string | null, ids: number[], kind?: 'dungeon' | 'raid') {
    const qc = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
    return renderHook(() => (kind ? useInstancePrefill(slug, ids, kind) : useInstancePrefill(slug, ids)), { wrapper });
}

describe('useInstancePrefill (W4)', () => {
    it('resolves a listed dungeon id and drops an unknown one', async () => {
        serveLists();
        const { result } = run(WOW_FOREVER_GAME_SLUG, [90000004, 999]);
        await waitFor(() => expect(result.current.instances).toHaveLength(1));
        expect(result.current.instances).toEqual([buildBasicInstanceDetail(DUNGEON, 'dungeon')]);
        expect(result.current.instances[0]?.category).toBe('dungeon');
        expect(result.current.isLoading).toBe(false);
    });

    it('ROK-2372: resolves a raid id against the RAID list when the request names it (a raid-born poll)', async () => {
        serveLists();
        const { result } = run(WOW_FOREVER_GAME_SLUG, [RAID.id], 'raid');
        await waitFor(() => expect(result.current.instances).toHaveLength(1));
        expect(result.current.instances).toEqual([buildBasicInstanceDetail(RAID, 'raid')]);
        expect(result.current.instances[0]?.category).toBe('raid');
        expect(result.current.isLoading).toBe(false);
    });

    it('ROK-2372: a raid request drops a dungeon id (only the raid list is read)', async () => {
        serveLists();
        const { result } = run(WOW_FOREVER_GAME_SLUG, [DUNGEON.id], 'raid');
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.instances).toEqual([]);
    });

    it('drops a raid id by default (only the dungeon list is read — the dungeon planner link)', async () => {
        serveLists();
        const { result } = run(WOW_FOREVER_GAME_SLUG, [RAID.id]);
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.instances).toEqual([]);
    });

    it('fetches the instance detail when the list row has no minimum level (as a manual pick does)', async () => {
        const RETAIL: WowInstanceDto = { id: 63, name: 'Deadmines', shortName: 'DM', expansion: 'Classic' };
        server.use(
            http.get(INSTANCES_URL, () => HttpResponse.json({ data: [RETAIL] })),
            http.get('http://localhost:3000/blizzard/instance/63', () => HttpResponse.json({
                id: 63, name: 'Deadmines', shortName: null, expansion: 'Classic', minimumLevel: 10, maximumLevel: 20, maxPlayers: 5, category: 'dungeon',
            })),
        );
        const { result } = run('world-of-warcraft', [63]);
        await waitFor(() => expect(result.current.instances[0]?.minimumLevel).toBe(10));
        expect(result.current.instances[0]?.shortName).toBe('DM');
        expect(result.current.isLoading).toBe(false);
    });

    it('stays idle for a non-WoW game or no ids', () => {
        expect(run('valheim', [90000004]).result.current).toEqual({ instances: [], isLoading: false });
        expect(run(WOW_FOREVER_GAME_SLUG, []).result.current).toEqual({ instances: [], isLoading: false });
    });
});
